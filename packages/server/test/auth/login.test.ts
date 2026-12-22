// 登录 401 响应体护栏：三类失败（用户不存在 / 密码错误 / 账号禁用）必须返回同一中文笼统文案，
// 不泄露账号状态。此前该响应体无任何测试断言——文案改动属无护栏变更，本文件补上。
// vi.mock 隔离 DB：login 只走 select().from().where().limit() 一条链，按用例预置行；
// 成功分支的 createSession 不参与本组用例（故无需 mock insert/update）。
import Fastify from 'fastify';
import { beforeAll, describe, expect, it, vi } from 'vitest';

// 假库内存行（vi.hoisted：mock 工厂与用例共享）
const state = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>> }));

vi.mock('../../src/db/index.js', () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => ({ limit: async () => state.rows }),
      }),
    }),
  },
}));

import { authRoutes } from '../../src/auth/routes.js';
import { hashPassword } from '../../src/auth/password.js';

describe('POST /api/auth/login 401 文案（不泄露账号状态）', () => {
  const app = Fastify();
  let correctHash: string;

  beforeAll(async () => {
    correctHash = hashPassword('correct-password');
    await app.register(authRoutes);
    await app.ready();
  });

  const login = (username: string, password: string) =>
    app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password } });

  it('用户不存在 → 401 + 中文笼统文案', async () => {
    state.rows = [];
    const res = await login('nobody', 'whatever');
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: '用户名或密码错误' });
  });

  it('密码错误 → 401 + 同一文案', async () => {
    state.rows = [{ id: 'acc-1', passwordHash: correctHash, disabledAt: null }];
    const res = await login('alice', 'wrong-password');
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: '用户名或密码错误' });
  });

  it('账号禁用（密码正确）→ 401 + 同一文案', async () => {
    state.rows = [{ id: 'acc-2', passwordHash: correctHash, disabledAt: new Date() }];
    const res = await login('bob', 'correct-password');
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: '用户名或密码错误' });
  });
});
