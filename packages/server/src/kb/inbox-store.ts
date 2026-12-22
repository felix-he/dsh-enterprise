/**
 * @file 投稿收件物理存储
 * @desc DATA_DIR/kb-inbox/<vaultId>/<submissionId>/body；在正式库 vaults 目录外。
 * @author felix-he
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { dataDir } from '../presets/bundle-store.js';
import { VAULT_ID_RE } from './store.js';

export function inboxRoot(): string {
  return join(dataDir(), 'kb-inbox');
}

/**
 * 投稿正文 storage_key（库内唯一；含 kb-inbox 前缀）
 * @param vaultId vault 业务键
 * @param submissionId 投稿行 id
 */
export function submissionStorageKey(vaultId: string, submissionId: string): string {
  if (!VAULT_ID_RE.test(vaultId)) throw new Error('invalid vaultId');
  return `kb-inbox/${vaultId}/${submissionId}/body`;
}

export function submissionBodyAbs(storageKey: string): string {
  const rel = storageKey.startsWith('kb-inbox/')
    ? storageKey.slice('kb-inbox/'.length)
    : storageKey;
  return join(inboxRoot(), ...rel.split('/'));
}

export async function writeSubmissionBody(storageKey: string, data: Buffer): Promise<void> {
  const abs = submissionBodyAbs(storageKey);
  await mkdir(dirname(abs), { recursive: true });
  await writeFile(abs, data);
}

export async function readSubmissionBody(storageKey: string): Promise<Buffer> {
  return readFile(submissionBodyAbs(storageKey));
}

export async function removeSubmissionBody(storageKey: string): Promise<void> {
  const abs = submissionBodyAbs(storageKey);
  const dir = dirname(abs);
  await rm(dir, { recursive: true, force: true }).catch(() => undefined);
}
