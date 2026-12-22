/**
 * @file 正文快照元数据与落盘
 * @desc 覆盖/删除正式库文件前保留字节；列表与按 id 读取供 restore。
 * @author felix-he
 */
import { createHash } from 'node:crypto';
import { desc, eq, and } from 'drizzle-orm';
import { uuidv7 } from '@dsh-enterprise/shared';
import { db } from '../db/index.js';
import { kbContentSnapshots } from '../db/schema.js';
import {
  readSnapshotBody,
  removeSnapshotBody,
  snapshotStorageKey,
  writeSnapshotBody,
} from './revision-store.js';

export type SnapshotReason = 'overwrite' | 'delete';

export interface SnapshotMeta {
  id: string;
  vaultId: string;
  targetPath: string;
  reason: SnapshotReason;
  contentSha256: string;
  contentBytes: number;
  createdBy: string;
  createdAt: Date;
}

/**
 * 在覆盖/删除前把当前文件字节写入 kb-revisions 并登记元数据
 * @param vaultId vault 业务键
 * @param targetPath vault 内相对路径
 * @param reason overwrite | delete
 * @param data 文件全文字节
 * @param accountId 操作管理员
 */
export async function captureContentSnapshot(
  vaultId: string,
  targetPath: string,
  reason: SnapshotReason,
  data: Buffer,
  accountId: string,
): Promise<SnapshotMeta> {
  const id = uuidv7();
  const storageKey = snapshotStorageKey(vaultId, id);
  const contentSha256 = createHash('sha256').update(data).digest('hex');
  await writeSnapshotBody(storageKey, data);
  const now = new Date();
  await db.insert(kbContentSnapshots).values({
    id,
    vaultId,
    targetPath,
    reason,
    contentSha256,
    contentBytes: data.length,
    storageKey,
    createdBy: accountId,
    createdAt: now,
  });
  return {
    id,
    vaultId,
    targetPath,
    reason,
    contentSha256,
    contentBytes: data.length,
    createdBy: accountId,
    createdAt: now,
  };
}

export async function listSnapshots(vaultId: string, targetPath: string): Promise<SnapshotMeta[]> {
  const rows = await db
    .select()
    .from(kbContentSnapshots)
    .where(
      and(eq(kbContentSnapshots.vaultId, vaultId), eq(kbContentSnapshots.targetPath, targetPath)),
    )
    .orderBy(desc(kbContentSnapshots.createdAt));
  return rows.map((r) => ({
    id: r.id,
    vaultId: r.vaultId,
    targetPath: r.targetPath,
    reason: r.reason,
    contentSha256: r.contentSha256,
    contentBytes: r.contentBytes,
    createdBy: r.createdBy,
    createdAt: r.createdAt,
  }));
}

export async function getSnapshotById(
  vaultId: string,
  snapshotId: string,
): Promise<(SnapshotMeta & { storageKey: string }) | null> {
  const rows = await db
    .select()
    .from(kbContentSnapshots)
    .where(and(eq(kbContentSnapshots.vaultId, vaultId), eq(kbContentSnapshots.id, snapshotId)))
    .limit(1);
  const r = rows[0];
  if (!r) return null;
  return {
    id: r.id,
    vaultId: r.vaultId,
    targetPath: r.targetPath,
    reason: r.reason,
    contentSha256: r.contentSha256,
    contentBytes: r.contentBytes,
    createdBy: r.createdBy,
    createdAt: r.createdAt,
    storageKey: r.storageKey,
  };
}

export async function loadSnapshotBytes(storageKey: string): Promise<Buffer> {
  return readSnapshotBody(storageKey);
}

export async function deleteSnapshotRecord(vaultId: string, snapshotId: string): Promise<void> {
  const snap = await getSnapshotById(vaultId, snapshotId);
  if (!snap) return;
  await removeSnapshotBody(snap.storageKey);
  await db.delete(kbContentSnapshots).where(eq(kbContentSnapshots.id, snapshotId));
}
