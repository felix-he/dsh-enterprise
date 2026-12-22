/**
 * @file 认证路由
 * @desc login / logout / me + 账号管理（admin）：登录统一 401 不区分用户不存在与密码错误，
 *   禁用账号同口径（不泄露禁用状态）；禁用与重置密码即撤销全部现有会话。
 * @author felix-he
 */
import type { FastifyInstance } from 'fastify';
import { Static, Type } from '@sinclair/typebox';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { uuidv7 } from '@dsh-enterprise/shared';
import { db } from '../db/index.js';
import { accounts, sessions } from '../db/schema.js';
import { hashPassword, verifyPassword } from './password.js';
import { createSession, revokeSession } from './session.js';
import { requireAdmin, requireUser } from './guard.js';

const loginBody = Type.Object({
  username: Type.String({ minLength: 1, maxLength: 64 }),
  password: Type.String({ minLength: 1, maxLength: 128 }),
});

const createAccountBody = Type.Object({
  username: Type.String({ minLength: 1, maxLength: 64 }),
  password: Type.String({ minLength: 8, maxLength: 128 }),
  displayName: Type.Optional(Type.String({ maxLength: 128 })),
  role: Type.Optional(
    Type.Union([Type.Literal('admin'), Type.Literal('user')], { default: 'user' }),
  ),
});

const resetPasswordBody = Type.Object({
  password: Type.String({ minLength: 8, maxLength: 128 }),
});

/**
 * 认证域路由注册
 * @param app Fastify 实例
 */
export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.post<{ Body: Static<typeof loginBody> }>(
    '/api/auth/login',
    { schema: { body: loginBody } },
    async (req, reply) => {
      const { username, password } = req.body;
      const rows = await db
        .select({
          id: accounts.id,
          passwordHash: accounts.passwordHash,
          disabledAt: accounts.disabledAt,
        })
        .from(accounts)
        .where(eq(accounts.username, username))
        .limit(1);
      const account = rows[0];
      // 统一 401：不区分用户不存在与密码错误；禁用账号同口径（不泄露禁用状态）。
      // 文案面向员工（启动器/CLI 原样展示），故用中文笼统提示，三类失败共用同一句
      if (!account || account.disabledAt || !verifyPassword(password, account.passwordHash)) {
        await reply.code(401).send({ error: '用户名或密码错误' });
        return;
      }
      const { token, expiresAt } = await createSession(account.id);
      return { token, expiresAt: expiresAt.toISOString() };
    },
  );

  app.post('/api/auth/logout', { preHandler: requireUser }, async (req) => {
    const token = req.headers.authorization?.slice('Bearer '.length) ?? '';
    await revokeSession(token);
    return { ok: true };
  });

  app.get('/api/auth/me', { preHandler: requireUser }, async (req) => {
    const { id, username, displayName, role } = req.account!;
    return { id, username, displayName, role };
  });

  // ── 账号管理（admin；治理面最小版：治理面可用须能建用户/管理员）──
  app.get('/api/admin/accounts', { preHandler: requireAdmin }, async () => {
    const rows = await db
      .select({
        id: accounts.id,
        username: accounts.username,
        displayName: accounts.displayName,
        role: accounts.role,
        disabledAt: accounts.disabledAt,
        createdAt: accounts.createdAt,
      })
      .from(accounts)
      .orderBy(desc(accounts.createdAt));
    return {
      accounts: rows.map((r) => ({
        ...r,
        disabled: r.disabledAt !== null,
        createdAt: r.createdAt.toISOString(),
      })),
    };
  });

  app.post<{ Body: Static<typeof createAccountBody> }>(
    '/api/admin/accounts',
    { preHandler: requireAdmin, schema: { body: createAccountBody } },
    async (req, reply) => {
      const { username, password, displayName, role } = req.body;
      const existing = await db
        .select({ id: accounts.id })
        .from(accounts)
        .where(eq(accounts.username, username))
        .limit(1);
      if (existing[0]) return reply.code(409).send({ error: '用户名已存在' });
      const id = uuidv7();
      await db.insert(accounts).values({
        id,
        username,
        passwordHash: hashPassword(password),
        displayName: displayName ?? null,
        role: role ?? 'user',
      });
      return { id, username, role: role ?? 'user' };
    },
  );

  // 禁用：置位 + 撤销其全部有效会话（现有会话立即失效）
  app.post('/api/admin/accounts/:id/disable', { preHandler: requireAdmin }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const rows = await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(eq(accounts.id, id))
      .limit(1);
    if (!rows[0]) return reply.code(404).send({ error: '账号不存在' });
    await db
      .update(accounts)
      .set({ disabledAt: new Date(), updatedAt: new Date() })
      .where(eq(accounts.id, id));
    await db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.accountId, id), isNull(sessions.revokedAt)));
    return { id, disabled: true };
  });

  app.post('/api/admin/accounts/:id/enable', { preHandler: requireAdmin }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const rows = await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(eq(accounts.id, id))
      .limit(1);
    if (!rows[0]) return reply.code(404).send({ error: '账号不存在' });
    await db
      .update(accounts)
      .set({ disabledAt: null, updatedAt: new Date() })
      .where(eq(accounts.id, id));
    return { id, disabled: false };
  });

  app.post<{ Body: Static<typeof resetPasswordBody> }>(
    '/api/admin/accounts/:id/reset-password',
    { preHandler: requireAdmin, schema: { body: resetPasswordBody } },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const rows = await db
        .select({ id: accounts.id })
        .from(accounts)
        .where(eq(accounts.id, id))
        .limit(1);
      if (!rows[0]) return reply.code(404).send({ error: '账号不存在' });
      await db
        .update(accounts)
        .set({ passwordHash: hashPassword(req.body.password), updatedAt: new Date() })
        .where(eq(accounts.id, id));
      // 重置密码 = 凭据泄露处置：撤销全部现有会话（重新登录）
      await db
        .update(sessions)
        .set({ revokedAt: new Date() })
        .where(and(eq(sessions.accountId, id), isNull(sessions.revokedAt)));
      return { id, ok: true };
    },
  );
}
