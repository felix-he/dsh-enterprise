// 预设提供商目录：单条校验与按条路由（store 以内存替身隔离，不依赖真实 PG）
import Fastify from 'fastify';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  rows: [] as Array<{
    id: string;
    providerId: string;
    displayName: string;
    endpoints: Array<{ protocol: string; baseUrl: string }>;
    updatedAt: string;
  }>,
  session: null as { role: 'admin' | 'user' } | null,
}));

vi.mock('../../src/auth/session.js', () => ({
  resolveSession: async () =>
    state.session
      ? {
          id: 'acc-1',
          username: state.session.role,
          displayName: null,
          role: state.session.role,
        }
      : null,
}));

vi.mock('../../src/provider-catalog/store.js', () => ({
  listProviderCatalog: async () => state.rows,
  providerIdTaken: async (providerId: string, exceptId?: string) =>
    state.rows.some((row) => row.providerId === providerId && row.id !== exceptId),
  insertProviderCatalog: async (input: {
    providerId: string;
    displayName: string;
    endpoints: Array<{ protocol: string; baseUrl: string }>;
  }) => {
    const row = {
      id: `row-${state.rows.length + 1}`,
      ...input,
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    state.rows.push(row);
    return row;
  },
  updateProviderCatalog: async (
    id: string,
    input: {
      providerId: string;
      displayName: string;
      endpoints: Array<{ protocol: string; baseUrl: string }>;
    },
  ) => {
    const index = state.rows.findIndex((row) => row.id === id);
    if (index < 0) return null;
    const row = { ...state.rows[index]!, ...input, updatedAt: '2026-01-02T00:00:00.000Z' };
    state.rows[index] = row;
    return row;
  },
  deleteProviderCatalog: async (id: string) => {
    const before = state.rows.length;
    state.rows = state.rows.filter((row) => row.id !== id);
    return state.rows.length < before;
  },
}));

import { applyCatalogProvider, CATALOG_ERRORS } from '../../src/provider-catalog/apply.js';
import { providerCatalogRoutes } from '../../src/provider-catalog/routes.js';

const validBody = {
  providerId: 'openai',
  displayName: 'OpenAI',
  endpoints: [
    { protocol: 'openai-completions' as const, baseUrl: 'https://api.openai.com/v1' },
    { protocol: 'openai-responses' as const, baseUrl: 'https://api.openai.com/v1' },
  ],
};

describe('applyCatalogProvider', () => {
  it('合法提供商通过', () => {
    const result = applyCatalogProvider(validBody);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.input.endpoints).toHaveLength(2);
  });

  it('同一协议与地址重复拒绝', () => {
    const endpoint = validBody.endpoints[0]!;
    expect(applyCatalogProvider({ ...validBody, endpoints: [endpoint, { ...endpoint }] })).toEqual({
      ok: false,
      error: CATALOG_ERRORS.endpointDup,
    });
  });

  it('密钥与模型字段拒绝', () => {
    expect(applyCatalogProvider({ ...validBody, apiKey: 'secret' })).toEqual({
      ok: false,
      error: CATALOG_ERRORS.secretField,
    });
    expect(applyCatalogProvider({ ...validBody, models: [{ id: 'gpt-4' }] })).toEqual({
      ok: false,
      error: CATALOG_ERRORS.modelField,
    });
  });
});

describe('/api/admin/provider-catalog', () => {
  const app = Fastify();
  const auth = (role: 'admin' | 'user' | null) => {
    state.session = role ? { role } : null;
  };
  const headers = { authorization: 'Bearer t' };

  beforeAll(async () => {
    await app.register(providerCatalogRoutes);
    await app.ready();
  });

  beforeEach(() => {
    state.rows = [];
    auth('admin');
  });

  it('GET 空列表', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/admin/provider-catalog', headers });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ providers: [] });
  });

  it('POST 后 GET 含该行，重复 providerId 409', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/api/admin/provider-catalog',
      headers,
      payload: validBody,
    });
    expect(created.statusCode).toBe(200);
    expect(created.json()).toMatchObject({ providerId: 'openai', displayName: 'OpenAI' });
    const again = await app.inject({
      method: 'POST',
      url: '/api/admin/provider-catalog',
      headers,
      payload: validBody,
    });
    expect(again.statusCode).toBe(409);
    expect(again.json()).toEqual({ error: CATALOG_ERRORS.providerIdTaken });
  });

  it('PUT 可改 providerId，DELETE 后列表为空', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/api/admin/provider-catalog',
      headers,
      payload: validBody,
    });
    const id = created.json().id as string;
    const updated = await app.inject({
      method: 'PUT',
      url: `/api/admin/provider-catalog/${id}`,
      headers,
      payload: { ...validBody, providerId: 'openai-proxy', displayName: 'OpenAI 代理' },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().providerId).toBe('openai-proxy');
    const removed = await app.inject({
      method: 'DELETE',
      url: `/api/admin/provider-catalog/${id}`,
      headers,
    });
    expect(removed.statusCode).toBe(200);
    const list = await app.inject({ method: 'GET', url: '/api/admin/provider-catalog', headers });
    expect(list.json()).toEqual({ providers: [] });
  });

  it('非管理员拒绝', async () => {
    auth('user');
    const res = await app.inject({ method: 'GET', url: '/api/admin/provider-catalog', headers });
    expect(res.statusCode).toBe(403);
  });
});
