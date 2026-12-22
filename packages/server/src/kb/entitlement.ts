/**
 * @file entitlement kb 字段装配
 * @desc 实时查询 kb_grants（join kb_vaults 取 displayName），供 /api/entitlement 拼装；
 *   maxGrantTs 为 revision 派生输入。
 * @author felix-he
 */
import { eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { kbGrants } from '../db/schema.js';
import { listGrantsForAccount } from './grants-query.js';

export interface KbEntitlement {
  retrievalEndpoint: string;
  // 凭据本体不进清单（凭据纪律）：仅为 KCT 换取端点引用
  credentialRef: string;
  toolPatch: {
    endpoint: string;
    vaults: { vaultId: string; displayName: string; canWrite: boolean }[];
  };
}

/**
 * 装配 kb 权益块（已登录恒返回 kb；vaults 可为空）
 * @param accountId 账号 ID
 * @returns maxGrantTs = 全部授权行时间戳最大值（revision 派生输入）
 */
export async function getKbEntitlement(
  accountId: string,
): Promise<{ kb: KbEntitlement; maxGrantTs: number }> {
  const grantVaults = await listGrantsForAccount(accountId);

  const kb: KbEntitlement = {
    retrievalEndpoint: '/api/kb/vaults',
    credentialRef: 'POST /api/kb/credentials',
    toolPatch: {
      endpoint: '/api/kb/vaults',
      vaults: grantVaults,
    },
  };

  const tsRows = await db
    .select({ updatedAt: kbGrants.updatedAt, createdAt: kbGrants.createdAt })
    .from(kbGrants)
    .where(eq(kbGrants.accountId, accountId));
  const maxGrantTs = tsRows.reduce(
    (max, r) => Math.max(max, r.updatedAt.getTime(), r.createdAt.getTime()),
    0,
  );
  return { kb, maxGrantTs };
}
