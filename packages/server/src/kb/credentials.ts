/**
 * @file KCT 短期凭据
 * @desc 铸造（vault 快照落库 + 明文一次性返回）与消费端校验；纪律：明文 KCT 绝不进
 *   日志/审计/错误响应（凭据纪律），库中只存 sha256（session 同族机制）。
 * @author felix-he
 */
import { randomBytes } from 'node:crypto';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { uuidv7 } from '@dsh-enterprise/shared';
import { db } from '../db/index.js';
import { accounts, kbCredentials } from '../db/schema.js';
import { sha256Hex } from '../auth/session.js';
import { listGrantsForAccount, type KbGrantVault } from './grants-query.js';

export type KctVault = KbGrantVault;

export interface MintedKct {
  token: string; // 明文（仅铸造时返回一次）
  expiresAt: Date;
  vaults: KctVault[];
}

const DEFAULT_TTL_HOURS = 24;
const MAX_TTL_HOURS = 168;

/**
 * KCT TTL（小时）：默认 24，clamp 到 1..168
 * @param overrideHours 单测可选覆盖
 * @returns TTL 小时数
 */
export function kctTtlHours(overrideHours?: number): number {
  const base = overrideHours ?? DEFAULT_TTL_HOURS;
  if (!Number.isFinite(base)) return DEFAULT_TTL_HOURS;
  return Math.min(MAX_TTL_HOURS, Math.max(1, Math.floor(base)));
}

/**
 * 铸造：已登录即可签发（vaults 可为空）；快照 = 当时授权视图（含 canWrite），不参与鉴权；
 * 重复铸造 = 新行（start 幂等使重复无害）
 * @param accountId 账号 ID
 */
export async function mintKct(accountId: string): Promise<MintedKct> {
  const vaults = await listGrantsForAccount(accountId);

  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + kctTtlHours() * 3_600_000);
  await db.insert(kbCredentials).values({
    id: uuidv7(),
    accountId,
    tokenHash: sha256Hex(token),
    scope: 'kb:read',
    // 铸造时点授权记录（取证用）：不参与消费端校验——授权面每请求实时查 grants，
    // 授权收紧/放宽均即时生效（认证/授权分离：KCT 只做认证，不做授权快照）
    vaultSnapshot: vaults,
    expiresAt,
  });
  return { token, expiresAt, vaults };
}

export interface ResolvedKct {
  kctId: string;
  accountId: string;
  vaults: KctVault[];
}

/**
 * 消费端校验（每请求）：tokenHash 匹配 + 未撤销 + 未过期 + 账号未禁用（禁用即失效，
 * 与 session 失效语义一致）；任一不满足 → null（路由层统一 401 不区分原因）。
 * 授权实时化（认证/授权分离）：vaults 每请求实时查 kb_grants ∩ kb_vaults——
 * KCT 只证明"你是谁"，授权面由服务端当前 grants 决定：撤销即时 403、新增即时可用，
 * vaultSnapshot 落库仅作铸造时点取证记录，不参与校验
 * @param token 明文 KCT
 * @returns 凭据归属与实时授权集；无效返回 null
 */
export async function resolveKct(token: string): Promise<ResolvedKct | null> {
  const rows = await db
    .select({
      id: kbCredentials.id,
      accountId: kbCredentials.accountId,
    })
    .from(kbCredentials)
    .innerJoin(accounts, eq(kbCredentials.accountId, accounts.id))
    .where(
      and(
        eq(kbCredentials.tokenHash, sha256Hex(token)),
        isNull(kbCredentials.revokedAt),
        gt(kbCredentials.expiresAt, new Date()),
        isNull(accounts.disabledAt),
      ),
    )
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  const vaults = await listGrantsForAccount(row.accountId);
  return { kctId: row.id, accountId: row.accountId, vaults };
}

/**
 * 凭据作废（治理闭环：设备丢失/凭据泄露由管理员即时切断；admin 端点调用）
 * @param id 凭据行 ID
 * @returns revoked = 本次作废；already = 已作废（幂等成功）；missing = 不存在（路由层 404）
 */
export async function revokeKctById(id: string): Promise<'revoked' | 'already' | 'missing'> {
  const existing = await db
    .select({ revokedAt: kbCredentials.revokedAt })
    .from(kbCredentials)
    .where(eq(kbCredentials.id, id))
    .limit(1);
  const row = existing[0];
  if (!row) return 'missing';
  if (row.revokedAt !== null) return 'already';
  await db
    .update(kbCredentials)
    .set({ revokedAt: new Date() })
    .where(and(eq(kbCredentials.id, id), isNull(kbCredentials.revokedAt)));
  return 'revoked';
}
