/**
 * @file 投稿审核合入门面
 * @desc admin 待审队列、对照正式库、通过/驳回；收件正文不回写。
 * @author felix-he
 */
import { and, count, desc, eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { accounts, kbSubmissions } from '../db/schema.js';
import {
  ArticleConflictError,
  deleteDocument,
  GovernanceAuditError,
  putDocument,
  type PutDocResult,
} from './article-write.js';
import { recordGovernanceEvent } from './governance-audit.js';
import { readSubmissionBody } from './inbox-store.js';
import { readKbDocFile } from './scanner.js';
import { kbIndexes } from './search-index.js';
import { KbPathError } from './store.js';
import {
  acceptReviewTargetPath,
  assertWritableRelPath,
  normalizeReviewTargetPath,
} from './write-path.js';

export class SubmissionNotPendingError extends Error {
  readonly code = 'submission_not_pending';
  constructor() {
    super('submission_not_pending');
  }
}

export class SubmissionNotFoundError extends Error {
  readonly code = 'not_found';
  constructor() {
    super('not_found');
  }
}

export interface AdminSubmissionListItem {
  id: string;
  vaultId: string;
  accountId: string;
  submitterUsername: string | null;
  suggestedTitle: string | null;
  suggestedPath: string | null;
  sha256: string;
  bytes: number;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: Date;
}

export interface FormalPreview {
  targetPath: string;
  exists: boolean;
  sha256: string | null;
  content: string | null;
}

export interface ReviewContext {
  submission: AdminSubmissionListItem & { content: string };
  formal: FormalPreview | null;
}

async function loadSubmissionRow(
  vaultId: string,
  submissionId: string,
): Promise<typeof kbSubmissions.$inferSelect | null> {
  const [row] = await db
    .select()
    .from(kbSubmissions)
    .where(and(eq(kbSubmissions.id, submissionId), eq(kbSubmissions.vaultId, vaultId)))
    .limit(1);
  return row ?? null;
}

async function readFormalPreview(vaultId: string, targetPath: string): Promise<FormalPreview> {
  const doc = await readKbDocFile(vaultId, targetPath);
  if (doc === null) {
    return { targetPath, exists: false, sha256: null, content: null };
  }
  return {
    targetPath,
    exists: true,
    sha256: doc.sha256,
    content: doc.content,
  };
}

function mapListRow(
  row: typeof kbSubmissions.$inferSelect,
  submitterUsername: string | null,
): AdminSubmissionListItem {
  return {
    id: row.id,
    vaultId: row.vaultId,
    accountId: row.accountId,
    submitterUsername,
    suggestedTitle: row.suggestedTitle,
    suggestedPath: row.suggestedPath,
    sha256: row.contentSha256,
    bytes: row.contentBytes,
    status: row.status,
    createdAt: row.createdAt,
  };
}

export async function listSubmissionsForAdmin(
  vaultId: string,
  opts: { status: 'pending' | 'approved' | 'rejected'; limit: number; offset: number },
): Promise<{ total: number; submissions: AdminSubmissionListItem[] }> {
  if (kbIndexes.getTree(vaultId) === null) throw new Error('vault_not_registered');
  const where = and(eq(kbSubmissions.vaultId, vaultId), eq(kbSubmissions.status, opts.status));
  const [totalRow] = await db.select({ n: count() }).from(kbSubmissions).where(where);
  const rows = await db
    .select({
      submission: kbSubmissions,
      submitterUsername: accounts.username,
    })
    .from(kbSubmissions)
    .leftJoin(accounts, eq(kbSubmissions.accountId, accounts.id))
    .where(where)
    .orderBy(desc(kbSubmissions.createdAt))
    .limit(opts.limit)
    .offset(opts.offset);
  return {
    total: Number(totalRow?.n ?? 0),
    submissions: rows.map((r) => mapListRow(r.submission, r.submitterUsername)),
  };
}

export async function getReviewContext(
  vaultId: string,
  submissionId: string,
  targetPathQuery?: string | null,
): Promise<ReviewContext | null> {
  if (kbIndexes.getTree(vaultId) === null) throw new Error('vault_not_registered');
  const row = await loadSubmissionRow(vaultId, submissionId);
  if (!row) return null;
  let body: Buffer;
  try {
    body = await readSubmissionBody(row.storageKey);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return null;
    throw err;
  }
  const [acct] = await db
    .select({ username: accounts.username })
    .from(accounts)
    .where(eq(accounts.id, row.accountId))
    .limit(1);
  const base = mapListRow(row, acct?.username ?? null);
  const normalized = normalizeReviewTargetPath(row.suggestedPath, targetPathQuery);
  const formal =
    normalized && acceptReviewTargetPath(normalized)
      ? await readFormalPreview(vaultId, normalized)
      : null;
  return {
    submission: { ...base, content: body.toString('utf8') },
    formal,
  };
}

export interface ApproveSubmissionInput {
  reviewerId: string;
  targetPath: string;
  content: string;
  formalSha256?: string | null;
}

export interface ApproveSubmissionResult extends PutDocResult {
  submissionId: string;
  status: 'approved';
}

async function revertApprovedPut(
  vaultId: string,
  targetPath: string,
  putResult: PutDocResult,
  priorContent: string | null,
  reviewerId: string,
): Promise<void> {
  try {
    if (putResult.created) {
      await deleteDocument(vaultId, targetPath, reviewerId);
    } else if (priorContent !== null) {
      await putDocument(vaultId, targetPath, priorContent, reviewerId, null);
    }
  } catch {
    // 回滚尽力而为；原错误仍向上抛
  }
}

export async function approveSubmission(
  vaultId: string,
  submissionId: string,
  input: ApproveSubmissionInput,
): Promise<ApproveSubmissionResult> {
  const row = await loadSubmissionRow(vaultId, submissionId);
  if (!row) throw new SubmissionNotFoundError();
  if (row.status !== 'pending') throw new SubmissionNotPendingError();
  try {
    assertWritableRelPath(input.targetPath, 'doc');
  } catch (err) {
    if (err instanceof KbPathError) throw err;
    throw err;
  }
  const priorFormal = await readKbDocFile(vaultId, input.targetPath);
  const priorContent = priorFormal?.content ?? null;
  let putResult: PutDocResult;
  try {
    putResult = await putDocument(
      vaultId,
      input.targetPath,
      input.content,
      input.reviewerId,
      input.formalSha256 ?? null,
    );
  } catch (err) {
    if (err instanceof ArticleConflictError) throw err;
    throw err;
  }
  try {
    await recordGovernanceEvent({
      accountId: input.reviewerId,
      vaultId,
      action: 'submission_approve',
      targetPath: input.targetPath,
      targetSha256: putResult.sha256,
      targetBytes: putResult.bytes,
    });
    const reviewedAt = new Date();
    const updated = await db
      .update(kbSubmissions)
      .set({
        status: 'approved',
        reviewedBy: input.reviewerId,
        reviewedAt,
        resolvedPath: input.targetPath,
      })
      .where(and(eq(kbSubmissions.id, submissionId), eq(kbSubmissions.status, 'pending')))
      .returning({ id: kbSubmissions.id });
    if (updated.length === 0) {
      await revertApprovedPut(vaultId, input.targetPath, putResult, priorContent, input.reviewerId);
      throw new SubmissionNotPendingError();
    }
  } catch (err) {
    if (err instanceof SubmissionNotPendingError) throw err;
    await revertApprovedPut(vaultId, input.targetPath, putResult, priorContent, input.reviewerId);
    throw new GovernanceAuditError();
  }
  return {
    submissionId,
    status: 'approved',
    ...putResult,
  };
}

export async function rejectSubmission(
  vaultId: string,
  submissionId: string,
  reviewerId: string,
): Promise<{ submissionId: string; status: 'rejected' }> {
  const row = await loadSubmissionRow(vaultId, submissionId);
  if (!row) throw new SubmissionNotFoundError();
  if (row.status !== 'pending') throw new SubmissionNotPendingError();
  const reviewedAt = new Date();
  const updated = await db
    .update(kbSubmissions)
    .set({
      status: 'rejected',
      reviewedBy: reviewerId,
      reviewedAt,
      resolvedPath: null,
    })
    .where(and(eq(kbSubmissions.id, submissionId), eq(kbSubmissions.status, 'pending')))
    .returning({ id: kbSubmissions.id });
  if (updated.length === 0) throw new SubmissionNotPendingError();
  try {
    await recordGovernanceEvent({
      accountId: reviewerId,
      vaultId,
      action: 'submission_reject',
      targetPath: row.suggestedPath ?? undefined,
      targetSha256: row.contentSha256,
      targetBytes: row.contentBytes,
    });
  } catch {
    await db
      .update(kbSubmissions)
      .set({
        status: 'pending',
        reviewedBy: null,
        reviewedAt: null,
        resolvedPath: null,
      })
      .where(and(eq(kbSubmissions.id, submissionId), eq(kbSubmissions.status, 'rejected')));
    throw new GovernanceAuditError();
  }
  return { submissionId, status: 'rejected' };
}

/** 单测：正式路径下当前全文 sha256 */
export async function formalSha256At(vaultId: string, targetPath: string): Promise<string | null> {
  const doc = await readKbDocFile(vaultId, targetPath);
  return doc?.sha256 ?? null;
}
