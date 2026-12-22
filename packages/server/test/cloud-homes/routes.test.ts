// 云 home 治理路由：vi.mock 隔离数据库与监督进程客户端
import Fastify from 'fastify';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CloudHostRequestError } from '@dsh-enterprise/cloud-host/client';
import type { CloudHomeView } from '@dsh-enterprise/cloud-host/types';

const state = vi.hoisted(() => ({
  accounts: [] as Array<{ username: string }>,
  desktopPackages: [] as Array<{ version: string; status: string; platform: string }>,
  session: null as { role: 'admin' | 'user' } | null,
  homes: new Map<string, CloudHomeView>(),
  approvedRuntime: null as string | null,
  nextPort: 18080,
  clientCalls: 0,
  supervisorNotReady: false,
  readyVersions: ['0.2.2-rc.5', '0.2.3-rc.1'] as string[],
  entries: new Map<string, string>(),
}));

vi.mock('../../src/auth/session.js', () => ({
  resolveSession: async () =>
    state.session
      ? {
          id: 'acc-1',
          username: 'admin',
          displayName: null,
          role: state.session.role,
        }
      : null,
}));

vi.mock('../../src/cloud-homes/materialize-payload.js', () => ({
  latestCloudArtifact: async () => null,
  buildCloudMaterializePayload: vi.fn(async () => ({
    serverUrl: 'http://127.0.0.1',
    signingPublicKey: 'k',
    trustedPublicKeys: ['k'],
    artifact: null,
    presets: [],
    modelProfile: { catalogProviders: [], customProviders: [] },
    deepseekApiKey: null,
    account: { username: 'test', displayName: null },
    credentials: { enterpriseKb: 'token' },
  })),
  findAccountIdByUsername: vi.fn(async (username: string) =>
    username === 'alice' || username === 'bob' ? `id-${username}` : null,
  ),
}));

vi.mock('../../src/db/index.js', async () => {
  const { accounts, desktopPackages } = await import('../../src/db/schema.js');
  const columnMap = new Map<string, string>();
  const registerColumns = (table: Record<string, unknown>) => {
    for (const [tsKey, col] of Object.entries(table)) {
      if (
        col != null &&
        typeof col === 'object' &&
        typeof (col as { name?: unknown }).name === 'string'
      ) {
        columnMap.set((col as { name: string }).name, tsKey);
      }
    }
  };
  registerColumns(accounts as unknown as Record<string, unknown>);
  registerColumns(desktopPackages as unknown as Record<string, unknown>);
  const decodeEq = (cond: unknown): Array<[string, unknown]> => {
    const pairs: Array<[string, unknown]> = [];
    const walk = (node: unknown): void => {
      if (node == null || typeof node !== 'object') return;
      const chunks = (node as { queryChunks?: unknown[] }).queryChunks;
      if (!Array.isArray(chunks)) return;
      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        if (chunk == null || typeof chunk !== 'object') continue;
        if (
          typeof (chunk as { name?: unknown }).name === 'string' &&
          !('value' in chunk) &&
          !('queryChunks' in chunk)
        ) {
          for (let j = i + 1; j < chunks.length; j++) {
            const v = chunks[j];
            let bound: unknown;
            let hit = false;
            if (v == null || typeof v !== 'object') {
              bound = v;
              hit = true;
            } else {
              const val = (v as { value?: unknown }).value;
              if (val !== undefined && !Array.isArray(val) && typeof val !== 'object') {
                bound = val;
                hit = true;
              }
            }
            if (hit) {
              const name = (chunk as { name: string }).name;
              pairs.push([columnMap.get(name) ?? name, bound]);
              break;
            }
          }
        } else if (Array.isArray((chunk as { queryChunks?: unknown[] }).queryChunks)) {
          walk(chunk);
        }
      }
    };
    walk(cond);
    return pairs;
  };
  const matches = (row: Record<string, unknown>, pairs: Array<[string, unknown]>): boolean =>
    pairs.every(([k, v]) => row[k] === v);
  const makeSelect = () => {
    const chain = {
      table: null as unknown,
      wherePairs: [] as Array<[string, unknown]>,
      limitN: undefined as number | undefined,
      from(t: unknown) {
        chain.table = t;
        return chain;
      },
      where(c: unknown) {
        chain.wherePairs.push(...decodeEq(c));
        return chain;
      },
      limit(n?: number) {
        if (typeof n === 'number') chain.limitN = n;
        return chain;
      },
      then(onFulfilled: (rows: unknown[]) => void, onRejected?: (e: unknown) => void) {
        try {
          let rows =
            chain.table === accounts
              ? state.accounts.filter((r) => matches(r, chain.wherePairs))
              : chain.table === desktopPackages
                ? state.desktopPackages.filter((r) => matches(r, chain.wherePairs))
                : [];
          if (chain.limitN !== undefined) rows = rows.slice(0, chain.limitN);
          onFulfilled(rows);
        } catch (e) {
          onRejected?.(e);
        }
      },
    };
    return chain;
  };
  return {
    db: {
      select: () => makeSelect(),
    },
  };
});

import { cloudHomeAdminRoutes } from '../../src/cloud-homes/routes.js';
import { setCloudHostClient, type CloudHostClient } from '../../src/cloud-homes/client.js';

function mockClient(): CloudHostClient {
  return {
    async provision(username) {
      state.clientCalls += 1;
      const existing = state.homes.get(username);
      const now = new Date().toISOString();
      const port = existing?.port ?? state.nextPort++;
      const view: CloudHomeView = {
        username,
        port,
        status: 'running',
        entryReady: true,
        runningVersion: state.approvedRuntime,
        provisionedAt: existing?.provisionedAt ?? now,
        updatedAt: now,
      };
      state.homes.set(username, view);
      return view;
    },
    async stop(username) {
      state.clientCalls += 1;
      const row = state.homes.get(username);
      if (!row) throw new Error('missing');
      const view = {
        ...row,
        status: 'stopped' as const,
        entryReady: false,
        updatedAt: new Date().toISOString(),
      };
      state.homes.set(username, view);
      return view;
    },
    async start(username) {
      state.clientCalls += 1;
      const row = state.homes.get(username);
      if (!row) throw new Error('missing');
      const view = {
        ...row,
        status: 'running' as const,
        entryReady: true,
        updatedAt: new Date().toISOString(),
      };
      state.homes.set(username, view);
      return view;
    },
    async get(username) {
      state.clientCalls += 1;
      return state.homes.get(username) ?? null;
    },
    async list() {
      state.clientCalls += 1;
      return [...state.homes.values()];
    },
    async getApprovedRuntime() {
      state.clientCalls += 1;
      return { desktopVersion: state.approvedRuntime };
    },
    async listRuntimePreparations(versions) {
      state.clientCalls += 1;
      return {
        preparations: versions.map((desktopVersion) => ({
          desktopVersion,
          status: state.readyVersions.includes(desktopVersion) ? 'ready' : 'pending',
        })),
      };
    },
    async retryRuntimePreparation() {
      return { ok: true };
    },
    async approveRuntime(desktopVersion) {
      state.clientCalls += 1;
      if (state.supervisorNotReady) {
        throw new CloudHostRequestError(409, 'runtime_not_ready');
      }
      state.approvedRuntime = desktopVersion;
      return { desktopVersion };
    },
    async materialize(username) {
      state.clientCalls += 1;
      const row = state.homes.get(username);
      if (!row) throw new Error('missing');
      const view = { ...row, updatedAt: new Date().toISOString() };
      state.homes.set(username, view);
      return view;
    },
    async getEntry(username: string) {
      state.clientCalls += 1;
      const url = state.entries.get(username);
      if (!url) return null;
      return { url };
    },
    async pluginAction(username) {
      state.clientCalls += 1;
      const row = state.homes.get(username);
      if (!row) throw new Error('missing');
      return row;
    },
    async sweepUnpublishedPlugin() {
      state.clientCalls += 1;
    },
    async listInstalledPlugins(username) {
      state.clientCalls += 1;
      const row = state.homes.get(username);
      if (!row) throw new Error('missing');
      return { plugins: [{ name: '@acme/demo', version: '1.0.0' }] };
    },
  };
}

describe('/api/admin/cloud-homes', () => {
  const app = Fastify();
  const headers = { authorization: 'Bearer t' };

  beforeAll(async () => {
    setCloudHostClient(mockClient());
    await app.register(cloudHomeAdminRoutes);
    await app.ready();
  });

  beforeEach(() => {
    process.env.CLOUD_HOST_BROWSER_HOST = '192.168.0.36';
    state.entries.clear();
    state.accounts = [{ username: 'alice' }, { username: 'bob' }];
    state.desktopPackages = [{ version: '0.2.2-rc.5', status: 'published', platform: 'win-x64' }];
    state.session = { role: 'admin' };
    state.homes.clear();
    state.approvedRuntime = null;
    state.supervisorNotReady = false;
    state.nextPort = 18080;
    state.clientCalls = 0;
  });

  it('账号不存在时 404 且不调用监督进程', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/cloud-homes/nobody/provision',
      headers,
    });
    expect(res.statusCode).toBe(404);
    expect(state.clientCalls).toBe(0);
  });

  it('开通为两个账号分配不同端口', async () => {
    const a = await app.inject({
      method: 'POST',
      url: '/api/admin/cloud-homes/alice/provision',
      headers,
    });
    const b = await app.inject({
      method: 'POST',
      url: '/api/admin/cloud-homes/bob/provision',
      headers,
    });
    expect(a.statusCode).toBe(200);
    expect(b.statusCode).toBe(200);
    const bodyA = a.json() as CloudHomeView;
    const bodyB = b.json() as CloudHomeView;
    expect(bodyA.port).not.toBe(bodyB.port);
    expect(bodyA).not.toHaveProperty('notice');
  });

  it('账号存在但未开通时 stop/start 返回 404 not_provisioned', async () => {
    const stopRes = await app.inject({
      method: 'POST',
      url: '/api/admin/cloud-homes/alice/stop',
      headers,
    });
    const startRes = await app.inject({
      method: 'POST',
      url: '/api/admin/cloud-homes/alice/start',
      headers,
    });
    expect(stopRes.statusCode).toBe(404);
    expect(startRes.statusCode).toBe(404);
    expect(stopRes.json()).toEqual({ error: 'not_provisioned' });
    expect(startRes.json()).toEqual({ error: 'not_provisioned' });
  });

  it('非管理员 403', async () => {
    state.session = { role: 'user' };
    const res = await app.inject({
      method: 'GET',
      url: '/api/admin/cloud-homes',
      headers,
    });
    expect(res.statusCode).toBe(403);
  });

  it('管理端列表响应不含启动令牌 query', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/admin/cloud-homes/alice/provision',
      headers,
    });
    const res = await app.inject({
      method: 'GET',
      url: '/api/admin/cloud-homes',
      headers,
    });
    expect(res.statusCode).toBe(200);
    expect(String(res.payload)).not.toMatch(/token=/);
  });

  it('展示已发布 win-x64 版本的云端验收状态', async () => {
    state.desktopPackages = [
      { version: '0.2.2-rc.5', status: 'published', platform: 'win-x64' },
      { version: '0.2.3-rc.1', status: 'published', platform: 'win-x64' },
      { version: '9.9.9', status: 'published', platform: 'win-x64' },
      { version: '0.2.2-rc.5', status: 'published', platform: 'linux-x64' },
    ];
    state.readyVersions = ['0.2.2-rc.5', '0.2.3-rc.1'];
    const res = await app.inject({
      method: 'GET',
      url: '/api/admin/cloud-homes/runtime/candidates',
      headers,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      preparations: [
        { desktopVersion: '9.9.9', status: 'pending' },
        { desktopVersion: '0.2.3-rc.1', status: 'ready' },
        { desktopVersion: '0.2.2-rc.5', status: 'ready' },
      ],
    });
  });

  it('读取已批准官方运行时', async () => {
    state.approvedRuntime = '0.2.2-rc.5';
    const res = await app.inject({
      method: 'GET',
      url: '/api/admin/cloud-homes/runtime',
      headers,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ desktopVersion: '0.2.2-rc.5' });
  });

  it('未发布版本批准时 409 且不调用监督进程', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/cloud-homes/runtime/approve',
      headers,
      payload: { desktopVersion: '9.9.9' },
    });
    expect(res.statusCode).toBe(409);
    expect(state.clientCalls).toBe(0);
  });

  it('已发布但云端验收未通过时 409', async () => {
    state.supervisorNotReady = true;
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/cloud-homes/runtime/approve',
      headers,
      payload: { desktopVersion: '0.2.2-rc.5' },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: 'runtime_not_ready' });
    expect(state.clientCalls).toBe(1);
  });

  it('手动物化：home 未开通 404；成功时不回显凭据', async () => {
    const misses = await app.inject({
      method: 'POST',
      url: '/api/admin/cloud-homes/alice/materialize',
      headers,
    });
    expect(misses.statusCode).toBe(404);
    expect(misses.json()).toEqual({ error: 'not_provisioned' });
    await app.inject({
      method: 'POST',
      url: '/api/admin/cloud-homes/alice/provision',
      headers,
    });
    const ok = await app.inject({
      method: 'POST',
      url: '/api/admin/cloud-homes/alice/materialize',
      headers,
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().credentials).toBeUndefined();
    expect(String(ok.payload)).not.toContain('token');
  });

  it('已发布且监督进程批准成功时 200', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/cloud-homes/runtime/approve',
      headers,
      payload: { desktopVersion: '0.2.2-rc.5' },
    });
    expect(res.statusCode).toBe(200);
    expect(state.clientCalls).toBe(1);
    expect(res.json()).toEqual({ desktopVersion: '0.2.2-rc.5' });
  });

  it('插件列表：账号不存在时不调用监督进程', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/admin/cloud-homes/nobody/plugins',
      headers,
    });
    expect(res.statusCode).toBe(404);
    expect(state.clientCalls).toBe(0);
  });

  it('管理端入口：已开通且 getEntry 有值时返回 url 与 bridge', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/admin/cloud-homes/alice/provision',
      headers,
    });
    state.entries.set('alice', 'http://192.168.0.36:18080/?token=fake-entry-token');
    state.clientCalls = 0;
    const res = await app.inject({
      method: 'GET',
      url: '/api/admin/cloud-homes/alice/entry',
      headers,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { url: string; bridge: string };
    expect(body.url).toBe('http://192.168.0.36:18080/?token=fake-entry-token');
    expect(body.bridge).toBe('http://192.168.0.36:3921/entry-bridge');
    expect(body.bridge.endsWith('/entry-bridge')).toBe(true);
    expect(body.bridge).not.toMatch(/token/i);
    expect(state.clientCalls).toBe(2);
  });

  it('管理端入口：账号不存在 404 且不调用监督进程', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/admin/cloud-homes/nobody/entry',
      headers,
    });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: 'not_found' });
    expect(state.clientCalls).toBe(0);
  });

  it('管理端入口：未开通 404 not_provisioned', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/admin/cloud-homes/alice/entry',
      headers,
    });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: 'not_provisioned' });
  });

  it('管理端入口：getEntry 为 null 时 404', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/admin/cloud-homes/alice/provision',
      headers,
    });
    const res = await app.inject({
      method: 'GET',
      url: '/api/admin/cloud-homes/alice/entry',
      headers,
    });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: 'not_found' });
  });

  it('插件列表：仅含包名与版本', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/admin/cloud-homes/alice/provision',
      headers,
    });
    state.clientCalls = 0;
    const res = await app.inject({
      method: 'GET',
      url: '/api/admin/cloud-homes/alice/plugins',
      headers,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ plugins: [{ name: '@acme/demo', version: '1.0.0' }] });
    expect(String(res.payload)).not.toMatch(/token/i);
    expect(String(res.payload)).not.toContain('session');
    expect(state.clientCalls).toBe(2);
  });
});
