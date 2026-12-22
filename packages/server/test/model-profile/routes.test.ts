// 模型配置 §5.3 路由：store / 目录 store 以内存替身隔离
import Fastify from 'fastify';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SavedProviderRow } from '../../src/model-profile/types.js';

const state = vi.hoisted(() => ({
  snapshot: { deepseekApiKey: null as string | null, providers: [] as SavedProviderRow[] },
  defaultModel: null as { provider: string; model: string; reasoningEffort: string } | null,
  owned: false,
  legacyDeepseek: null as string | null,
  catalogIds: ['anthropic', 'openai'] as string[],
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

vi.mock('../../src/model-profile/store.js', () => ({
  loadModelSnapshot: async () => ({ ...state.snapshot, providers: [...state.snapshot.providers] }),
  isDeepseekApiKeySaved: async () =>
    !!(state.owned
      ? state.snapshot.deepseekApiKey
      : (state.legacyDeepseek ?? state.snapshot.deepseekApiKey)),
  ensureDeepseekOwnership: async () => {
    state.owned = true;
  },
  setDeepseekApiKey: async (value: string | null) => {
    state.owned = true;
    state.snapshot.deepseekApiKey = value;
    state.legacyDeepseek = null;
  },
  getProviderApiKey: async (providerId: string) => {
    const row = state.snapshot.providers.find((p) => p.providerId === providerId);
    return row?.apiKey?.trim() ? row.apiKey : null;
  },
  upsertSavedProvider: async (row: SavedProviderRow) => {
    const idx = state.snapshot.providers.findIndex((p) => p.providerId === row.providerId);
    if (idx >= 0) {
      state.snapshot.providers = state.snapshot.providers.map((p, i) => (i === idx ? row : p));
    } else {
      state.snapshot.providers = [...state.snapshot.providers, row];
    }
  },
  deleteSavedProvider: async (providerId: string) => {
    const before = state.snapshot.providers.length;
    state.snapshot.providers = state.snapshot.providers.filter((p) => p.providerId !== providerId);
    return state.snapshot.providers.length < before;
  },
  hasDeepseekOwnership: async () => state.owned,
  loadDefaultModel: async () => (state.defaultModel ? { ...state.defaultModel } : null),
  saveDefaultModel: async (value: { provider: string; model: string; reasoningEffort: string }) => {
    state.defaultModel = { ...value };
  },
  deleteDefaultModel: async () => {
    state.defaultModel = null;
  },
}));

vi.mock('../../src/provider-catalog/store.js', () => ({
  listProviderCatalog: async () =>
    state.catalogIds.map((providerId, i) => ({
      id: `cat-${i}`,
      providerId,
      displayName: providerId,
      endpoints: [{ protocol: 'openai-completions', baseUrl: 'https://example.com/v1' }],
      updatedAt: '2026-01-01T00:00:00.000Z',
    })),
}));

import { modelProfileRoutes } from '../../src/model-profile/routes.js';
import { MODEL_PROFILE_ERRORS } from '../../src/model-profile/apply.js';
import { DISCOVER_ERRORS } from '../../src/model-profile/discover.js';

const catalogPayload = () => ({
  kind: 'catalog' as const,
  providerId: 'anthropic',
  displayName: 'Anthropic',
  protocol: 'anthropic-messages' as const,
  baseUrl: 'https://api.anthropic.com',
  models: [{ id: 'claude-sonnet', inputTypes: ['text'] as const }],
  apiKey: 'sk-ant-secret',
});

const customPayload = () => ({
  kind: 'custom' as const,
  providerId: 'my-gw',
  displayName: 'My GW',
  protocol: 'openai-completions' as const,
  baseUrl: 'https://gw.example.com/v1',
  models: [{ id: 'gpt-4o' }],
  apiKey: 'sk-gw-secret',
});

const customWithReasoning = () => ({
  ...customPayload(),
  models: [
    {
      id: 'gpt-4o',
      inputTypes: ['text'] as const,
      reasoningEfforts: [{ level: 'high', sendValue: 'high' }],
    },
  ],
});

describe('/api/admin/model-profile & model-providers', () => {
  const app = Fastify();
  const headers = { authorization: 'Bearer t' };
  const auth = (role: 'admin' | 'user' | null) => {
    state.session = role ? { role } : null;
  };

  beforeAll(async () => {
    await app.register(modelProfileRoutes);
    await app.ready();
  });

  beforeEach(() => {
    state.snapshot = { deepseekApiKey: null, providers: [] };
    state.defaultModel = null;
    state.owned = false;
    state.legacyDeepseek = null;
    auth('admin');
  });

  it('GET deepseek 未保存；settings 回落 saved=true 且不下发明文到 admin GET', async () => {
    state.legacyDeepseek = 'sk-legacy-ds';
    const res = await app.inject({
      method: 'GET',
      url: '/api/admin/model-profile/deepseek-api-key',
      headers,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ saved: true });
    expect(res.body).not.toContain('sk-legacy');
  });

  it('PUT 官方密钥后 GET model-profile 含明文', async () => {
    const put = await app.inject({
      method: 'PUT',
      url: '/api/admin/model-profile/deepseek-api-key',
      headers,
      payload: { deepseekApiKey: 'sk-ds-plain' },
    });
    expect(put.statusCode).toBe(200);
    auth('user');
    const sync = await app.inject({ method: 'GET', url: '/api/model-profile', headers });
    expect(sync.statusCode).toBe(200);
    expect(sync.json().deepseekApiKey).toBe('sk-ds-plain');
  });

  it('留空 PUT 保留原官方密钥', async () => {
    state.owned = true;
    state.snapshot.deepseekApiKey = 'sk-keep';
    const put = await app.inject({
      method: 'PUT',
      url: '/api/admin/model-profile/deepseek-api-key',
      headers,
      payload: {},
    });
    expect(put.statusCode).toBe(200);
    auth('user');
    const sync = await app.inject({ method: 'GET', url: '/api/model-profile', headers });
    expect(sync.json().deepseekApiKey).toBe('sk-keep');
  });

  it('DELETE 清除官方密钥', async () => {
    state.owned = true;
    state.snapshot.deepseekApiKey = 'sk-ds';
    const del = await app.inject({
      method: 'DELETE',
      url: '/api/admin/model-profile/deepseek-api-key',
      headers,
    });
    expect(del.json()).toEqual({ saved: false });
    auth('user');
    const sync = await app.inject({ method: 'GET', url: '/api/model-profile', headers });
    expect(sync.json().deepseekApiKey).toBeNull();
  });

  it('POST catalog 与 custom 后 GET 列表无 apiKey；model-profile 按 kind 拆分', async () => {
    const c = await app.inject({
      method: 'POST',
      url: '/api/admin/model-providers',
      headers,
      payload: catalogPayload(),
    });
    expect(c.statusCode).toBe(200);
    expect(c.json().apiKeySaved).toBe(true);
    expect(c.json()).not.toHaveProperty('apiKey');

    const u = await app.inject({
      method: 'POST',
      url: '/api/admin/model-providers',
      headers,
      payload: customPayload(),
    });
    expect(u.statusCode).toBe(200);

    const list = await app.inject({ method: 'GET', url: '/api/admin/model-providers', headers });
    expect(list.json().providers).toHaveLength(2);
    expect(JSON.stringify(list.json())).not.toContain('sk-ant');
    expect(JSON.stringify(list.json())).not.toContain('sk-gw');

    auth('user');
    const sync = await app.inject({ method: 'GET', url: '/api/model-profile', headers });
    const doc = sync.json();
    expect(doc.catalogProviders).toHaveLength(1);
    expect(doc.customProviders).toHaveLength(1);
    expect(doc.catalogProviders[0].providerId).toBe('anthropic');
    expect(doc.customProviders[0].providerId).toBe('my-gw');
    expect(doc.catalogProviders[0].apiKey).toBe('sk-ant-secret');
    expect(list.json().providers[0].providerId).toBe('my-gw');
    expect(list.json().providers[1].providerId).toBe('anthropic');
  });

  it('PUT 留空保留提供商密钥；clearApiKey 清除', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/admin/model-providers',
      headers,
      payload: customPayload(),
    });
    const put = await app.inject({
      method: 'PUT',
      url: '/api/admin/model-providers/my-gw',
      headers,
      payload: { ...customPayload(), apiKey: '' },
    });
    expect(put.json().apiKeySaved).toBe(true);
    let sync = await app.inject({ method: 'GET', url: '/api/model-profile', headers });
    expect(sync.json().customProviders[0].apiKey).toBe('sk-gw-secret');

    const clearedBody = { ...customPayload() };
    delete (clearedBody as { apiKey?: string }).apiKey;
    const cleared = await app.inject({
      method: 'PUT',
      url: '/api/admin/model-providers/my-gw',
      headers,
      payload: { ...clearedBody, clearApiKey: true },
    });
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json().apiKeySaved).toBe(false);
    auth('user');
    sync = await app.inject({ method: 'GET', url: '/api/model-profile', headers });
    expect(sync.json().customProviders[0].apiKey).toBeNull();
  });

  it('DELETE 提供商后列表为空', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/admin/model-providers',
      headers,
      payload: customPayload(),
    });
    const del = await app.inject({
      method: 'DELETE',
      url: '/api/admin/model-providers/my-gw',
      headers,
    });
    expect(del.statusCode).toBe(200);
    const list = await app.inject({ method: 'GET', url: '/api/admin/model-providers', headers });
    expect(list.json().providers).toEqual([]);
  });

  it('空配置 model-profile 为空文档', async () => {
    auth('user');
    const sync = await app.inject({ method: 'GET', url: '/api/model-profile', headers });
    expect(sync.json()).toEqual({
      deepseekApiKey: null,
      catalogProviders: [],
      customProviders: [],
      defaultModel: null,
    });
  });

  it('保存合法默认模型后 GET 回显', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/admin/model-providers',
      headers,
      payload: customWithReasoning(),
    });
    const put = await app.inject({
      method: 'PUT',
      url: '/api/admin/model-profile/default-model',
      headers,
      payload: { provider: 'my-gw', model: 'gpt-4o', reasoningEffort: 'high' },
    });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toEqual({ provider: 'my-gw', model: 'gpt-4o', reasoningEffort: 'high' });
    auth('user');
    const sync = await app.inject({ method: 'GET', url: '/api/model-profile', headers });
    expect(sync.json().defaultModel).toEqual({
      provider: 'my-gw',
      model: 'gpt-4o',
      reasoningEffort: 'high',
    });
  });

  it('模型未声明推理档位时拒绝默认模型', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/admin/model-providers',
      headers,
      payload: customPayload(),
    });
    const res = await app.inject({
      method: 'PUT',
      url: '/api/admin/model-profile/default-model',
      headers,
      payload: { provider: 'my-gw', model: 'gpt-4o', reasoningEffort: 'high' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: MODEL_PROFILE_ERRORS.defaultModelReasoning });
  });

  it('默认模型校验失败不改变已保存值', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/admin/model-providers',
      headers,
      payload: customWithReasoning(),
    });
    const saved = await app.inject({
      method: 'PUT',
      url: '/api/admin/model-profile/default-model',
      headers,
      payload: { provider: 'my-gw', model: 'gpt-4o', reasoningEffort: 'high' },
    });
    expect(saved.statusCode).toBe(200);

    const cases: { payload: Record<string, unknown>; error: string }[] = [
      {
        payload: { provider: 'my-gw', model: 'gpt-4o' },
        error: MODEL_PROFILE_ERRORS.defaultModelFields,
      },
      {
        payload: { provider: 'nope', model: 'gpt-4o', reasoningEffort: 'high' },
        error: MODEL_PROFILE_ERRORS.defaultModelCombo,
      },
      {
        payload: { provider: 'my-gw', model: 'missing', reasoningEffort: 'high' },
        error: MODEL_PROFILE_ERRORS.defaultModelCombo,
      },
      {
        payload: { provider: 'my-gw', model: 'gpt-4o', reasoningEffort: 'low' },
        error: MODEL_PROFILE_ERRORS.defaultModelReasoning,
      },
    ];
    for (const { payload, error } of cases) {
      const res = await app.inject({
        method: 'PUT',
        url: '/api/admin/model-profile/default-model',
        headers,
        payload,
      });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error });
    }
    auth('user');
    const sync = await app.inject({ method: 'GET', url: '/api/model-profile', headers });
    expect(sync.json().defaultModel).toEqual({
      provider: 'my-gw',
      model: 'gpt-4o',
      reasoningEffort: 'high',
    });
  });

  it('管理员 GET 默认模型只返回三字段', async () => {
    state.defaultModel = { provider: 'my-gw', model: 'gpt-4o', reasoningEffort: 'high' };
    const res = await app.inject({
      method: 'GET',
      url: '/api/admin/model-profile/default-model',
      headers,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      defaultModel: { provider: 'my-gw', model: 'gpt-4o', reasoningEffort: 'high' },
    });
  });

  it('非管理员 PUT 默认模型拒绝', async () => {
    state.defaultModel = { provider: 'my-gw', model: 'gpt-4o', reasoningEffort: 'high' };
    auth('user');
    const res = await app.inject({
      method: 'PUT',
      url: '/api/admin/model-profile/default-model',
      headers,
      payload: { provider: 'my-gw', model: 'gpt-4o', reasoningEffort: 'low' },
    });
    expect(res.statusCode).toBe(403);
    expect(state.defaultModel).toEqual({
      provider: 'my-gw',
      model: 'gpt-4o',
      reasoningEffort: 'high',
    });
  });

  it('DELETE 默认模型：有行时清除，无行时仍返回 null', async () => {
    state.defaultModel = { provider: 'my-gw', model: 'gpt-4o', reasoningEffort: 'high' };
    const del = await app.inject({
      method: 'DELETE',
      url: '/api/admin/model-profile/default-model',
      headers,
    });
    expect(del.statusCode).toBe(200);
    expect(del.json()).toEqual({ defaultModel: null });
    expect(state.defaultModel).toBeNull();

    const again = await app.inject({
      method: 'DELETE',
      url: '/api/admin/model-profile/default-model',
      headers,
    });
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual({ defaultModel: null });
    expect(state.defaultModel).toBeNull();
  });

  it('discover-models 表单密钥代发 / 响应不含密钥', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        new Response(JSON.stringify({ data: [{ id: 'doubao' }] }), { status: 200 }),
      );
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/model-providers/discover-models',
      headers,
      payload: {
        protocol: 'openai-completions',
        baseUrl: 'https://ark.cn-beijing.volces.com/api/coding/v3',
        apiKey: 'volc-ephemeral',
      },
    });
    expect(res.json()).toEqual({ models: [{ id: 'doubao', inputTypes: ['text'] }] });
    expect(res.body).not.toContain('volc-ephemeral');
    fetchSpy.mockRestore();

    auth('user');
    const forbidden = await app.inject({
      method: 'POST',
      url: '/api/admin/model-providers/discover-models',
      headers,
      payload: {
        protocol: 'openai-completions',
        baseUrl: 'https://gw.example.com/v1',
        apiKey: 'k',
      },
    });
    expect(forbidden.statusCode).toBe(403);
    auth('admin');
  });

  it('discover 成功 / 无密钥 / 非管理员', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/admin/model-providers',
      headers,
      payload: customPayload(),
    });
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        new Response(JSON.stringify({ data: [{ id: 'remote-m' }] }), { status: 200 }),
      );
    const ok = await app.inject({
      method: 'POST',
      url: '/api/admin/model-providers/my-gw/discover-models',
      headers,
      payload: { protocol: 'openai-completions', baseUrl: 'https://gw.example.com/v1' },
    });
    expect(ok.json()).toEqual({ models: [{ id: 'remote-m', inputTypes: ['text'] }] });
    expect(ok.body).not.toContain('sk-gw');
    fetchSpy.mockRestore();

    state.snapshot.providers = [
      {
        ...customPayload(),
        id: 'd0000000-0000-7000-8000-000000000004',
        createdAt: new Date('2024-01-01T00:00:00.000Z'),
        apiKeyEnv: 'MY_GW_API_KEY',
        apiKey: null,
        models: [{ id: 'gpt-4o', inputTypes: ['text'] as const }],
      },
    ];
    const noKey = await app.inject({
      method: 'POST',
      url: '/api/admin/model-providers/my-gw/discover-models',
      headers,
      payload: { protocol: 'openai-completions', baseUrl: 'https://gw.example.com/v1' },
    });
    expect(noKey.statusCode).toBe(400);
    expect(noKey.json()).toEqual({ error: DISCOVER_ERRORS.noKey });

    const failFetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('', { status: 401 }));
    state.snapshot.providers[0]!.apiKey = 'sk-gw-secret';
    const unauth = await app.inject({
      method: 'POST',
      url: '/api/admin/model-providers/my-gw/discover-models',
      headers,
      payload: { protocol: 'openai-completions', baseUrl: 'https://gw.example.com/v1' },
    });
    expect(unauth.json()).toEqual({ error: DISCOVER_ERRORS.failed });
    failFetch.mockRestore();

    auth('user');
    const forbidden = await app.inject({
      method: 'POST',
      url: '/api/admin/model-providers/my-gw/discover-models',
      headers,
      payload: { protocol: 'openai-completions', baseUrl: 'https://gw.example.com/v1' },
    });
    expect(forbidden.statusCode).toBe(403);
  });

  it('非管理员写操作拒绝', async () => {
    auth('user');
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/model-providers',
      headers,
      payload: customPayload(),
    });
    expect(res.statusCode).toBe(403);
  });

  it('custom 占用目录 id 拒绝', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/model-providers',
      headers,
      payload: { ...customPayload(), providerId: 'openai' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: MODEL_PROFILE_ERRORS.catalogIdTaken });
  });

  it('apiKeyEnv 与官方引用名冲突时 POST 拒绝', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/model-providers',
      headers,
      payload: { ...customPayload(), providerId: 'deepseek' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: MODEL_PROFILE_ERRORS.apiKeyEnvConflict });
  });
});
