/**
 * @file 新库整包装载前置条件
 * @desc 初次整包仅允许 vault 未注册且物理目录不存在；已有库拒绝再次整包（不删不换文件）。
 * @author felix-he
 */
import { stat } from 'node:fs/promises';
import { getVault } from './service.js';
import { vaultDir } from './store.js';

export const VAULT_ALREADY_EXISTS = 'vault_already_exists';

/**
 * 判定是否已存在（注册行或物理目录任一即视为已有库）
 * @param vaultId vault 业务键
 */
export async function vaultExistsForBootstrap(vaultId: string): Promise<boolean> {
  const registered = await getVault(vaultId);
  if (registered) return true;
  const st = await stat(vaultDir(vaultId)).catch(() => null);
  return !!(st && st.isDirectory());
}

/**
 * 整包装载前断言库尚不存在
 * @throws Error message = vault_already_exists
 */
export async function assertVaultAbsentForBootstrap(vaultId: string): Promise<void> {
  if (await vaultExistsForBootstrap(vaultId)) {
    throw new Error(VAULT_ALREADY_EXISTS);
  }
}

/**
 * 仅检查物理目录（供无 DB 的 loader 路径使用；与 assertVaultAbsentForBootstrap 的目录半一致）
 * @throws Error message = vault_already_exists
 */
export async function assertVaultDirAbsent(vaultId: string): Promise<void> {
  const st = await stat(vaultDir(vaultId)).catch(() => null);
  if (st?.isDirectory()) {
    throw new Error(VAULT_ALREADY_EXISTS);
  }
}