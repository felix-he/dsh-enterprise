/**
 * @file 授权实时查询
 * @desc 人与库的可读/可写装配（KCT 消费与铸造快照共用行形状）。
 * @author felix-he
 */
import { eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { kbGrants, kbVaults } from '../db/schema.js';

export interface KbGrantVault {
  vaultId: string;
  displayName: string;
  canWrite: boolean;
}

/**
 * 当前账号的全部库授权（按 vaultId 排序）
 * @param accountId 账号 ID
 */
export async function listGrantsForAccount(accountId: string): Promise<KbGrantVault[]> {
  const rows = await db
    .select({
      vaultId: kbVaults.vaultId,
      displayName: kbVaults.displayName,
      canWrite: kbGrants.canWrite,
    })
    .from(kbGrants)
    .innerJoin(kbVaults, eq(kbGrants.vaultId, kbVaults.vaultId))
    .where(eq(kbGrants.accountId, accountId))
    .orderBy(kbVaults.vaultId);
  return rows.map((r) => ({
    vaultId: r.vaultId,
    displayName: r.displayName,
    canWrite: r.canWrite,
  }));
}