/**
 * @file 副本内容存储
 * @desc DATA_DIR/copies/<accountId>/<copyId>.tar（实体复制——禁 junction，自包含可迁移）。
 * @author felix-he
 */
import { copyFileSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { dataDir } from '../presets/bundle-store.js';

/**
 * DB 相对路径（DATA_DIR 基准）
 * @param accountId 账号 ID
 * @param copyId 副本业务键
 * @returns 相对路径
 */
export function copyTarPath(accountId: string, copyId: string): string {
  return join('copies', accountId, `${copyId}.tar`);
}

export function copyAbsPath(relPath: string): string {
  return join(dataDir(), relPath);
}

/**
 * 实体复制：先写 .tmp 再原子替换（幂等覆盖时新 tar 完整落盘前不破坏旧 tar——失败不留半态）
 * @param srcAbs 源 tar 绝对路径
 * @param accountId 账号 ID
 * @param copyId 副本业务键
 */
export function materializeCopyTar(srcAbs: string, accountId: string, copyId: string): void {
  const abs = copyAbsPath(copyTarPath(accountId, copyId));
  mkdirSync(dirname(abs), { recursive: true });
  const tmp = `${abs}.tmp`;
  copyFileSync(srcAbs, tmp);
  rmSync(abs, { force: true });
  renameSync(tmp, abs);
}
