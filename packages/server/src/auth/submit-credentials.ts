/**
 * @file ENTERPRISE_SUBMIT 短期提交凭据
 * @desc 与 KCT（kb/credentials.ts）同构——opaque token 只存哈希、TTL（默认 24 小时）、
 *   可撤销；preset 域 scope 恒 preset:submit（不含 publish：提交恒 draft，publish 决策留在治理端
 *   admin 工作流）；插件市场 extension:submit 开放铸造（全员可提交）与之并存、scope 隔离。
 *   纪律：明文 token 绝不进日志/审计/错误响应（凭据纪律），仅铸造时返回一次；
 *   铸造门 = admin 角色或 settings 白名单 preset_submit_allowlist（admin API 维护，
 *   「联系管理员开通提交权限」的产品语义落点），资格每铸造时实时判定（认证/授权分离）。
 * @author felix-he
 */
import { randomBytes } from 'node:crypto';
import { and, desc, eq, gt, isNull } from 'drizzle-orm';
import { uuidv7 } from '@dsh-enterprise/shared';
import { db } from '../db/index.js';
import { accounts, settings, submitCredentials } from '../db/schema.js';
import { sha256Hex } from './session.js';

export const SUBMIT_SCOPE = 'preset:submit';

// 插件市场提交 scope：开放铸造（无白名单门禁），与 preset:submit 隔离互不通用
export const EXTENSION_SUBMIT_SCOPE = 'extension:submit';

const ALLOWLIST_KEY = 'preset_submit_allowlist';
const DEFAULT_TTL_HOURS = 24;
const MAX_TTL_HOURS = 168;

/**
 * 提交凭据 TTL（小时）：默认 24，clamp 到 1..168（KCT 同款纪律）
 * @param overrideHours 单测可选覆盖
 * @returns TTL 小时数
 */
export function submitTtlHours(overrideHours?: number): number {
  const base = overrideHours ?? DEFAULT_TTL_HOURS;
  if (!Number.isFinite(base)) return DEFAULT_TTL_HOURS;
  return Math.min(MAX_TTL_HOURS, Math.max(1, Math.floor(base)));
}

/**
 * 读取提交白名单（settings 存 username 数组）：损坏/缺失视为空（fail closed）
 * @returns 白名单用户名列表
 */
export async function getSubmitAllowlist(): Promise<string[]> {
  const rows = await db
    .select({ value: settings.value })
    .from(settings)
    .where(eq(settings.key, ALLOWLIST_KEY))
    .limit(1);
  try {
    const parsed = JSON.parse(rows[0]?.value ?? '[]') as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((u): u is string => typeof u === 'string' && u.length > 0);
  } catch {
    return [];
  }
}

/**
 * 全量替换提交白名单（去重 + 排序后落 settings）
 * @param usernames 替换后的完整用户名集合
 * @returns 归一化后的白名单
 */
export async function setSubmitAllowlist(usernames: string[]): Promise<string[]> {
  const normalized = [...new Set(usernames)].sort();
  const value = JSON.stringify(normalized);
  await db
    .insert(settings)
    .values({ key: ALLOWLIST_KEY, value })
    .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date() } });
  return normalized;
}

/**
 * 提交资格实时判定：admin 或白名单内（账号须存在）
 * @param accountId 账号 ID
 * @returns 是否可提交 preset
 */
export async function canSubmitPresets(accountId: string): Promise<boolean> {
  const rows = await db
    .select({ role: accounts.role, username: accounts.username })
    .from(accounts)
    .where(eq(accounts.id, accountId))
    .limit(1);
  const account = rows[0];
  if (!account) return false;
  if (account.role === 'admin') return true;
  return (await getSubmitAllowlist()).includes(account.username);
}

export interface MintedSubmitCredential {
  token: string; // 明文（仅铸造时返回一次）
  expiresAt: Date;
}

/**
 * 铸造 preset 提交凭据：无提交资格 → null（路由层 403 no_submit_grant）；
 * 重复铸造 = 新行（start 幂等使重复无害）
 * @param accountId 账号 ID
 * @returns 明文 token（仅此一次）+ 过期时间；无资格返回 null
 */
export async function mintSubmitCredential(
  accountId: string,
): Promise<MintedSubmitCredential | null> {
  if (!(await canSubmitPresets(accountId))) return null;
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + submitTtlHours() * 3_600_000);
  await db.insert(submitCredentials).values({
    id: uuidv7(),
    accountId,
    tokenHash: sha256Hex(token),
    scope: SUBMIT_SCOPE,
    expiresAt,
  });
  return { token, expiresAt };
}

/**
 * 插件市场铸造：与 mintSubmitCredential 同构，但无白名单门禁——插件市场基线
 * 「全员可提交」（不调 canSubmitPresets），实名归因落在 submittedBy；重复铸造 = 新行
 * @param accountId 账号 ID
 * @returns 明文 token（仅此一次）+ 过期时间
 */
export async function mintExtensionSubmitCredential(
  accountId: string,
): Promise<MintedSubmitCredential> {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + submitTtlHours() * 3_600_000);
  await db.insert(submitCredentials).values({
    id: uuidv7(),
    accountId,
    tokenHash: sha256Hex(token),
    scope: EXTENSION_SUBMIT_SCOPE,
    expiresAt,
  });
  return { token, expiresAt };
}

export interface ResolvedSubmitCredential {
  credentialId: string;
  accountId: string;
  username: string;
  displayName: string | null;
  role: 'admin' | 'user'; // 实时取账号角色（admin 直提 / 非 admin 谱系，每请求判定）
}

/**
 * 消费端校验（每请求）：tokenHash 匹配 + scope 相符 + 未撤销 + 未过期 + 账号未禁用；
 * 任一不满足 → null（路由层统一 401 不区分原因）；scope 缺省 preset:submit（既有调用零回归）
 * @param token 明文凭据 token
 * @param scope 校验的 scope（缺省 preset:submit）
 * @returns 凭据归属与实时账号角色；无效返回 null
 */
export async function resolveSubmitCredential(
  token: string,
  scope: string = SUBMIT_SCOPE,
): Promise<ResolvedSubmitCredential | null> {
  const rows = await db
    .select({
      credentialId: submitCredentials.id,
      accountId: submitCredentials.accountId,
      username: accounts.username,
      displayName: accounts.displayName,
      role: accounts.role,
    })
    .from(submitCredentials)
    .innerJoin(accounts, eq(submitCredentials.accountId, accounts.id))
    .where(
      and(
        eq(submitCredentials.tokenHash, sha256Hex(token)),
        eq(submitCredentials.scope, scope),
        isNull(submitCredentials.revokedAt),
        gt(submitCredentials.expiresAt, new Date()),
        isNull(accounts.disabledAt),
      ),
    )
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  return {
    credentialId: row.credentialId,
    accountId: row.accountId,
    username: row.username,
    displayName: row.displayName,
    role: row.role,
  };
}

/**
 * 凭据作废（治理闭环；admin 端点调用）
 * @param id 凭据行 ID
 * @returns revoked = 本次作废；already = 已作废（幂等成功）；missing = 不存在（路由层 404）
 */
export async function revokeSubmitCredentialById(
  id: string,
): Promise<'revoked' | 'already' | 'missing'> {
  const existing = await db
    .select({ revokedAt: submitCredentials.revokedAt })
    .from(submitCredentials)
    .where(eq(submitCredentials.id, id))
    .limit(1);
  const row = existing[0];
  if (!row) return 'missing';
  if (row.revokedAt !== null) return 'already';
  await db
    .update(submitCredentials)
    .set({ revokedAt: new Date() })
    .where(and(eq(submitCredentials.id, id), isNull(submitCredentials.revokedAt)));
  return 'revoked';
}

/**
 * 凭据列表（admin 治理视图）：status 派生（active/expired/revoked）；
 * 不暴露 tokenHash（凭据纪律）
 * @param limit 最近行数上限
 * @returns 凭据行列表（含 username）
 */
export async function listSubmitCredentials(limit = 200): Promise<
  {
    id: string;
    accountId: string;
    username: string | null;
    createdAt: string;
    expiresAt: string;
    revokedAt: string | null;
    status: 'active' | 'expired' | 'revoked';
  }[]
> {
  const rows = await db
    .select({
      id: submitCredentials.id,
      accountId: submitCredentials.accountId,
      username: accounts.username,
      createdAt: submitCredentials.createdAt,
      expiresAt: submitCredentials.expiresAt,
      revokedAt: submitCredentials.revokedAt,
    })
    .from(submitCredentials)
    .leftJoin(accounts, eq(submitCredentials.accountId, accounts.id))
    .orderBy(desc(submitCredentials.createdAt))
    .limit(limit);
  const now = Date.now();
  return rows.map((r) => ({
    id: r.id,
    accountId: r.accountId,
    username: r.username,
    createdAt: r.createdAt.toISOString(),
    expiresAt: r.expiresAt.toISOString(),
    revokedAt: r.revokedAt?.toISOString() ?? null,
    status: r.revokedAt ? 'revoked' : r.expiresAt.getTime() <= now ? 'expired' : 'active',
  }));
}
