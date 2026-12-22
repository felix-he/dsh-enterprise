/**
 * @file 按篇写入门面
 * @desc 治理端新建/覆盖/删除正式库 md 与附件；覆盖/删除前快照；写后索引与统计。
 * @author felix-he
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { captureContentSnapshot, getSnapshotById, loadSnapshotBytes } from './content-snapshot.js';
import { recordGovernanceEvent } from './governance-audit.js';
import { readKbDocFile } from './scanner.js';
import { getVault, syncVaultAfterArticleMutation } from './service.js';
import { assetMaxBytes, KbPathError, resolveVaultPath, vaultDir } from './store.js';
import type { KbGovernanceAction } from './governance-audit.js';
import { assertWritableRelPath } from './write-path.js';

export class ArticleConflictError extends Error {
  readonly code = 'content_conflict';
  constructor() {
    super('content_conflict');
  }
}

/** 磁盘已变但索引/统计未同步；调用方可 POST refresh 对账 */
export class ArticleSyncError extends Error {
  readonly code = 'vault_sync_failed';
  constructor(cause?: unknown) {
    super('vault_sync_failed');
    if (cause instanceof Error) this.cause = cause;
  }
}

/** 治理审计落库失败：磁盘与索引已回滚 */
export class GovernanceAuditError extends Error {
  readonly code = 'governance_unavailable';
  constructor() {
    super('governance_unavailable');
  }
}

export interface PutDocResult {
  path: string;
  title: string;
  sha256: string;
  bytes: number;
  created: boolean;
}

export interface PutAssetResult {
  path: string;
  sha256: string;
  bytes: number;
  created: boolean;
}

async function assertVaultReady(vaultId: string): Promise<void> {
  const v = await getVault(vaultId);
  if (!v) throw new Error('vault_not_registered');
  const rootSt = await stat(vaultDir(vaultId)).catch(() => null);
  if (!rootSt?.isDirectory()) throw new Error('vault_not_loaded');
}

/**
 * 读取已存在文件全文；不存在 → null。存在但不可读 → target_read_failed（禁止误判为新建）。
 */
async function readExistingFileBytes(vaultId: string, relPath: string): Promise<Buffer | null> {
  const abs = resolveVaultPath(vaultId, relPath);
  const st = await stat(abs).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return null;
    throw err;
  });
  if (st === null) return null;
  if (!st.isFile()) throw new Error('not_a_file');
  try {
    return await readFile(abs);
  } catch {
    throw new Error('target_read_failed');
  }
}

async function revertDisk(abs: string, prior: Buffer | null, created: boolean): Promise<void> {
  try {
    if (created) await rm(abs, { force: true });
    else if (prior) await writeFile(abs, prior);
  } catch {
    // 回滚尽力而为；原错误仍向上抛
  }
}

async function syncAfterDiskChange(vaultId: string): Promise<void> {
  try {
    await syncVaultAfterArticleMutation(vaultId);
  } catch (err) {
    throw new ArticleSyncError(err);
  }
}

async function recordGovernanceOrRollback(
  vaultId: string,
  abs: string,
  prior: Buffer | null,
  created: boolean,
  audit: () => Promise<void>,
): Promise<void> {
  try {
    await audit();
  } catch {
    await revertDisk(abs, prior, created);
    try {
      await syncAfterDiskChange(vaultId);
    } catch (syncErr) {
      throw new ArticleSyncError(syncErr);
    }
    throw new GovernanceAuditError();
  }
}

/**
 * 写入或覆盖一篇 markdown
 * @param expectSha256 可选；覆盖时与磁盘当前 sha 不一致则 ArticleConflictError
 */
export async function putDocument(
  vaultId: string,
  relPath: string,
  content: string,
  accountId: string,
  expectSha256?: string | null,
  opts?: { governanceAction?: KbGovernanceAction },
): Promise<PutDocResult> {
  assertWritableRelPath(relPath, 'doc');
  await assertVaultReady(vaultId);
  const buf = Buffer.from(content, 'utf8');
  const prior = await readExistingFileBytes(vaultId, relPath);
  const created = prior === null;
  if (!created) {
    const priorSha = createHash('sha256').update(prior).digest('hex');
    if (expectSha256 && expectSha256 !== priorSha) throw new ArticleConflictError();
    await captureContentSnapshot(vaultId, relPath, 'overwrite', prior, accountId);
  }
  const abs = resolveVaultPath(vaultId, relPath);
  await mkdir(dirname(abs), { recursive: true });
  const sha256 = createHash('sha256').update(buf).digest('hex');
  try {
    await writeFile(abs, buf);
    await syncAfterDiskChange(vaultId);
  } catch (err) {
    await revertDisk(abs, prior, created);
    throw err;
  }
  const doc = await readKbDocFile(vaultId, relPath);
  const action = opts?.governanceAction ?? (created ? 'doc_create' : ('doc_overwrite' as const));
  await recordGovernanceOrRollback(vaultId, abs, prior, created, () =>
    recordGovernanceEvent({
      accountId,
      vaultId,
      action,
      targetPath: relPath,
      targetSha256: sha256,
      targetBytes: buf.length,
    }),
  );
  return {
    path: relPath,
    title: doc?.title ?? relPath.split('/').pop()!.replace(/\.md$/i, ''),
    sha256,
    bytes: buf.length,
    created,
  };
}

export async function deleteDocument(
  vaultId: string,
  relPath: string,
  accountId: string,
): Promise<void> {
  assertWritableRelPath(relPath, 'doc');
  await assertVaultReady(vaultId);
  const prior = await readExistingFileBytes(vaultId, relPath);
  if (prior === null) throw new Error('not_found');
  await captureContentSnapshot(vaultId, relPath, 'delete', prior, accountId);
  const abs = resolveVaultPath(vaultId, relPath);
  try {
    await rm(abs, { force: true });
    await syncAfterDiskChange(vaultId);
  } catch (err) {
    await writeFile(abs, prior).catch(() => undefined);
    throw err;
  }
  await recordGovernanceOrRollback(vaultId, abs, prior, false, () =>
    recordGovernanceEvent({
      accountId,
      vaultId,
      action: 'doc_delete',
      targetPath: relPath,
      targetSha256: createHash('sha256').update(prior).digest('hex'),
      targetBytes: prior.length,
    }),
  );
}

export async function putAsset(
  vaultId: string,
  relPath: string,
  data: Buffer,
  accountId: string,
): Promise<PutAssetResult> {
  assertWritableRelPath(relPath, 'asset');
  await assertVaultReady(vaultId);
  if (data.length > assetMaxBytes()) throw new Error('asset_too_large');
  const prior = await readExistingFileBytes(vaultId, relPath);
  const created = prior === null;
  if (prior) await captureContentSnapshot(vaultId, relPath, 'overwrite', prior, accountId);
  const abs = resolveVaultPath(vaultId, relPath);
  await mkdir(dirname(abs), { recursive: true });
  const sha256 = createHash('sha256').update(data).digest('hex');
  try {
    await writeFile(abs, data);
    await syncAfterDiskChange(vaultId);
  } catch (err) {
    await revertDisk(abs, prior, created);
    throw err;
  }
  await recordGovernanceOrRollback(vaultId, abs, prior, created, () =>
    recordGovernanceEvent({
      accountId,
      vaultId,
      action: 'asset_put',
      targetPath: relPath,
      targetSha256: sha256,
      targetBytes: data.length,
    }),
  );
  return { path: relPath, sha256, bytes: data.length, created };
}

export async function deleteAsset(
  vaultId: string,
  relPath: string,
  accountId: string,
): Promise<void> {
  assertWritableRelPath(relPath, 'asset');
  await assertVaultReady(vaultId);
  const prior = await readExistingFileBytes(vaultId, relPath);
  if (prior === null) throw new Error('not_found');
  await captureContentSnapshot(vaultId, relPath, 'delete', prior, accountId);
  const abs = resolveVaultPath(vaultId, relPath);
  try {
    await rm(abs, { force: true });
    await syncAfterDiskChange(vaultId);
  } catch (err) {
    await writeFile(abs, prior).catch(() => undefined);
    throw err;
  }
  await recordGovernanceOrRollback(vaultId, abs, prior, false, () =>
    recordGovernanceEvent({
      accountId,
      vaultId,
      action: 'asset_delete',
      targetPath: relPath,
      targetSha256: createHash('sha256').update(prior).digest('hex'),
      targetBytes: prior.length,
    }),
  );
}

export async function restoreSnapshot(
  vaultId: string,
  snapshotId: string,
  accountId: string,
  targetPath?: string,
): Promise<PutDocResult> {
  const snap = await getSnapshotById(vaultId, snapshotId);
  if (!snap) throw new Error('snapshot_not_found');
  const path = targetPath ?? snap.targetPath;
  assertWritableRelPath(path, 'doc');
  const body = await loadSnapshotBytes(snap.storageKey);
  const content = body.toString('utf8');
  return putDocument(vaultId, path, content, accountId, null, { governanceAction: 'doc_restore' });
}

export { KbPathError };
