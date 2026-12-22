/**
 * @file 投稿收件领域门面
 * @desc 创建投稿、我的列表/详情/统计；不按当次授权过滤历史行。
 * @author felix-he
 */
import { createHash } from 'node:crypto';
import { and, count, desc, eq, inArray } from 'drizzle-orm';
import { uuidv7 } from '@dsh-enterprise/shared';
import { db } from '../db/index.js';
import { kbSubmissions, kbVaults } from '../db/schema.js';
import { recordGovernanceEvent } from './governance-audit.js';
import {
  readSubmissionBody,
  removeSubmissionBody,
  submissionStorageKey,
  writeSubmissionBody,
} from './inbox-store.js';
import { KbPathError, submissionMaxBytes } from './store.js';
import { assertSuggestedPath } from './write-path.js';
import { kbIndexes } from './search-index.js';

export interface CreateSubmissionInput {
  accountId: string;
  vaultId: string;
  content: string;
  suggestedTitle?: string | null;
  suggestedPath?: string | null;
}

export interface SubmissionListItem {
  id: string;
  vaultId: string;
  status: 'pending' | 'approved' | 'rejected';
  suggestedTitle: string | null;
  suggestedPath: string | null;
  sha256: string;
  bytes: number;
  createdAt: Date;
}

export interface SubmissionDetail extends SubmissionListItem {
  content: string;
}

export class SubmissionTooLargeError extends Error {
  constructor() {
    super('submission_too_large');
  }
}

export class VaultNotRegisteredError extends Error {
  constructor() {
    super('vault_not_registered');
  }
}

/**
 * 目标库须已注册（索引侧口径与读链一致）
 * @param vaultId vault 业务键
 */
export function assertVaultRegisteredForSubmission(vaultId: string): void {
  if (kbIndexes.getTree(vaultId) === null) {
    throw new VaultNotRegisteredError();
  }
}

/**
 * 创建待审投稿：落盘 + 行 + 治理审计（无正文）
 */
export async function createSubmission(input: CreateSubmissionInput): Promise<SubmissionListItem> {
  assertVaultRegisteredForSubmission(input.vaultId);
  const utf8 = Buffer.from(input.content, 'utf8');
  if (utf8.length === 0) {
    throw new Error('empty_content');
  }
  if (utf8.length > submissionMaxBytes()) {
    throw new SubmissionTooLargeError();
  }
  let suggestedPath: string | null = null;
  if (input.suggestedPath != null && input.suggestedPath.trim() !== '') {
    suggestedPath = input.suggestedPath.trim();
    try {
      assertSuggestedPath(suggestedPath);
    } catch (err) {
      if (err instanceof KbPathError) throw err;
      throw err;
    }
  }
  let suggestedTitle: string | null = null;
  if (input.suggestedTitle != null && input.suggestedTitle.trim() !== '') {
    suggestedTitle = input.suggestedTitle.trim().slice(0, 128);
  }
  const id = uuidv7();
  const storageKey = submissionStorageKey(input.vaultId, id);
  const sha256 = createHash('sha256').update(utf8).digest('hex');
  const bytes = utf8.length;
  await writeSubmissionBody(storageKey, utf8);
  try {
    await db.insert(kbSubmissions).values({
      id,
      vaultId: input.vaultId,
      accountId: input.accountId,
      suggestedTitle,
      suggestedPath,
      contentSha256: sha256,
      contentBytes: bytes,
      storageKey,
      status: 'pending',
    });
    await recordGovernanceEvent({
      accountId: input.accountId,
      vaultId: input.vaultId,
      action: 'submission',
      targetPath: suggestedPath ?? undefined,
      targetSha256: sha256,
      targetBytes: bytes,
    });
  } catch (err) {
    await removeSubmissionBody(storageKey);
    await db.delete(kbSubmissions).where(eq(kbSubmissions.id, id));
    throw err;
  }
  const createdAt = new Date();
  return {
    id,
    vaultId: input.vaultId,
    status: 'pending',
    suggestedTitle,
    suggestedPath,
    sha256,
    bytes,
    createdAt,
  };
}

function rowToListItem(row: typeof kbSubmissions.$inferSelect): SubmissionListItem {
  return {
    id: row.id,
    vaultId: row.vaultId,
    status: row.status,
    suggestedTitle: row.suggestedTitle,
    suggestedPath: row.suggestedPath,
    sha256: row.contentSha256,
    bytes: row.contentBytes,
    createdAt: row.createdAt,
  };
}

export async function listSubmissionsForAccount(
  accountId: string,
  opts: { vaultId?: string; limit: number; offset: number },
): Promise<{ total: number; submissions: SubmissionListItem[] }> {
  const conds = [eq(kbSubmissions.accountId, accountId)];
  if (opts.vaultId) conds.push(eq(kbSubmissions.vaultId, opts.vaultId));
  const where = and(...conds);
  const [totalRow] = await db.select({ n: count() }).from(kbSubmissions).where(where);
  const rows = await db
    .select()
    .from(kbSubmissions)
    .where(where)
    .orderBy(desc(kbSubmissions.createdAt))
    .limit(opts.limit)
    .offset(opts.offset);
  return { total: Number(totalRow?.n ?? 0), submissions: rows.map(rowToListItem) };
}

export async function getSubmissionForAccount(
  accountId: string,
  submissionId: string,
): Promise<SubmissionDetail | null> {
  const [row] = await db
    .select()
    .from(kbSubmissions)
    .where(and(eq(kbSubmissions.id, submissionId), eq(kbSubmissions.accountId, accountId)))
    .limit(1);
  if (!row) return null;
  let body: Buffer;
  try {
    body = await readSubmissionBody(row.storageKey);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return null;
    throw err;
  }
  return {
    ...rowToListItem(row),
    content: body.toString('utf8'),
  };
}

export interface VaultSubmissionStats {
  vaultId: string;
  displayName: string | null;
  total: number;
  pending: number;
  approved: number;
  rejected: number;
}

export async function statsSubmissionsForAccount(
  accountId: string,
): Promise<{ byVault: VaultSubmissionStats[] }> {
  const rows = await db
    .select({
      vaultId: kbSubmissions.vaultId,
      status: kbSubmissions.status,
    })
    .from(kbSubmissions)
    .where(eq(kbSubmissions.accountId, accountId));
  const buckets = new Map<
    string,
    { total: number; pending: number; approved: number; rejected: number }
  >();
  for (const row of rows) {
    const b = buckets.get(row.vaultId) ?? { total: 0, pending: 0, approved: 0, rejected: 0 };
    b.total += 1;
    if (row.status === 'pending') b.pending += 1;
    else if (row.status === 'approved') b.approved += 1;
    else if (row.status === 'rejected') b.rejected += 1;
    buckets.set(row.vaultId, b);
  }
  const vaultIds = [...buckets.keys()];
  const names =
    vaultIds.length === 0
      ? []
      : await db
          .select({ vaultId: kbVaults.vaultId, displayName: kbVaults.displayName })
          .from(kbVaults)
          .where(inArray(kbVaults.vaultId, vaultIds));
  const nameMap = new Map(names.map((n) => [n.vaultId, n.displayName]));
  const byVault: VaultSubmissionStats[] = [...buckets.entries()].map(([vaultId, g]) => ({
    vaultId,
    displayName: nameMap.get(vaultId) ?? null,
    total: g.total,
    pending: g.pending,
    approved: g.approved,
    rejected: g.rejected,
  }));
  return { byVault };
}
