/**
 * @file 会话管理
 * @desc DB opaque token（可撤销）：token 明文仅签发时返回一次，库中只存 sha256；
 *   有效会话 = 未撤销且未过期且账号未禁用（禁用 → 现有会话立即失效）。
 * @author felix-he
 */
import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { uuidv7 } from '@dsh-enterprise/shared';
import { db } from '../db/index.js';
import { accounts, sessions } from '../db/schema.js';

const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export const sha256Hex = (value: string): string =>
  createHash('sha256').update(value).digest('hex');

export interface SessionAccount {
  id: string;
  username: string;
  displayName: string | null;
  role: 'admin' | 'user';
}

/**
 * 创建会话（opaque token 明文仅此一次返回，库中存 sha256）
 * @param accountId 账号 ID
 * @returns 明文 token 与过期时间
 */
export async function createSession(
  accountId: string,
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + TOKEN_TTL_MS);
  await db.insert(sessions).values({
    id: uuidv7(),
    accountId,
    tokenHash: sha256Hex(token),
    expiresAt,
  });
  return { token, expiresAt };
}

/**
 * 解析会话：有效会话 = 未撤销且未过期且账号未禁用（禁用 → 现有会话立即失效）
 * @param token 明文 Bearer token
 * @returns 账号信息；无有效会话返回 null
 */
export async function resolveSession(token: string): Promise<SessionAccount | null> {
  const rows = await db
    .select({
      id: accounts.id,
      username: accounts.username,
      displayName: accounts.displayName,
      role: accounts.role,
    })
    .from(sessions)
    .innerJoin(accounts, eq(sessions.accountId, accounts.id))
    .where(
      and(
        eq(sessions.tokenHash, sha256Hex(token)),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, new Date()),
        isNull(accounts.disabledAt),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

/**
 * 撤销会话（幂等：已撤销/不存在均视为成功）
 * @param token 明文 Bearer token
 */
export async function revokeSession(token: string): Promise<void> {
  await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(sessions.tokenHash, sha256Hex(token)), isNull(sessions.revokedAt)));
}
