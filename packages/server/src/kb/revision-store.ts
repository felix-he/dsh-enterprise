/**
 * @file 正文快照物理存储
 * @desc DATA_DIR/kb-revisions/<vaultId>/<snapshotId>/body；在正式库 vaults 目录外。
 * @author felix-he
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { dataDir } from '../presets/bundle-store.js';
import { VAULT_ID_RE } from './store.js';

export function revisionsRoot(): string {
  return join(dataDir(), 'kb-revisions');
}

/**
 * 快照字节的相对 storage_key（ vaultId/snapshotId/body ）
 * @param vaultId vault 业务键
 * @param snapshotId 快照行 id
 */
export function snapshotStorageKey(vaultId: string, snapshotId: string): string {
  if (!VAULT_ID_RE.test(vaultId)) throw new Error('invalid vaultId');
  return `${vaultId}/${snapshotId}/body`;
}

export function snapshotBodyAbs(storageKey: string): string {
  return join(revisionsRoot(), ...storageKey.split('/'));
}

export async function writeSnapshotBody(storageKey: string, data: Buffer): Promise<void> {
  const abs = snapshotBodyAbs(storageKey);
  await mkdir(dirname(abs), { recursive: true });
  await writeFile(abs, data);
}

export async function readSnapshotBody(storageKey: string): Promise<Buffer> {
  return readFile(snapshotBodyAbs(storageKey));
}

export async function removeSnapshotBody(storageKey: string): Promise<void> {
  const abs = snapshotBodyAbs(storageKey);
  const snapDir = dirname(abs);
  await rm(snapDir, { recursive: true, force: true }).catch(() => undefined);
}
