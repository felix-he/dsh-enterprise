import Fastify from 'fastify';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ owned: false }));

vi.mock('../../src/auth/session.js', () => ({
  resolveSession: async () => ({
    id: 'acc-1',
    username: 'admin',
    displayName: null,
    role: 'admin' as const,
  }),
}));

vi.mock('../../src/model-profile/store.js', () => ({
  hasDeepseekOwnership: async () => state.owned,
}));

vi.mock('../../src/db/index.js', () => ({
  db: {
    insert: () => ({
      values: () => ({
        onConflictDoUpdate: async () => undefined,
      }),
    }),
  },
}));

import { settingsRoutes } from '../../src/settings/routes.js';

const REJECT_MSG = '官方 DeepSeek 密钥已由模型模块管理，请使用模型配置接口写入或清除';

describe('PUT /api/settings/deepseek_api_key', () => {
  const app = Fastify();
  const headers = { authorization: 'Bearer t' };

  beforeAll(async () => {
    await app.register(settingsRoutes);
    await app.ready();
  });

  beforeEach(() => {
    state.owned = false;
  });

  it('尚未经模型模块写入时允许 PUT', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/api/settings/deepseek_api_key',
      headers,
      payload: { value: 'sk-legacy-key' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
  });

  it('模型模块已接管后拒绝 PUT', async () => {
    state.owned = true;
    const res = await app.inject({
      method: 'PUT',
      url: '/api/settings/deepseek_api_key',
      headers,
      payload: { value: 'sk-new-key' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: REJECT_MSG });
  });
});
