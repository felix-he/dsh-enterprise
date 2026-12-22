// 员工云 home 登录交接：vi.mock 隔离数据库与监督进程客户端
import Fastify from 'fastify';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloudHomeView } from '@dsh-enterprise/cloud-host/types';

const state = vi.hoisted(() => ({
  session: null as { username: string; role: 'admin' | 'user' } | null,
  homes: new Map<string, CloudHomeView>(),
  entries: new Map<string, string>(),
  entryCalls: [] as string[],
  nextPort: 18080,
}));

vi.mock('../../src/auth/session.js', () => ({
  resolveSession: async () =>
    state.session
      ? {
          id: 'acc-1',
          username: state.session.username,
          displayName: null,
          role: state.session.role,
        }
      : null,
}));

import { cloudHomeUserRoutes } from '../../src/cloud-homes/user-routes.js';
import { setCloudHostClient, type CloudHostClient } from '../../src/cloud-homes/client.js';

function mockClient(): CloudHostClient {
  return {
    async provision(username) {
      const port = state.nextPort++;
      const now = new Date().toISOString();
      const view: CloudHomeView = {
        username,
        port,
        status: 'running',
        entryReady: true,
        runningVersion: '0.2.2-rc.5',
        provisionedAt: now,
        updatedAt: now,
      };
      state.homes.set(username, view);
      return view;
    },
    async stop(username) {
      const row = state.homes.get(username)!;
      return { ...row, status: 'stopped', entryReady: false };
    },
    async start(username) {
      const row = state.homes.get(username)!;
      return { ...row, status: 'running', entryReady: true };
    },
    async get(username) {
      return state.homes.get(username) ?? null;
    },
    async list() {
      return [...state.homes.values()];
    },
    async getApprovedRuntime() {
      return { desktopVersion: '0.2.2-rc.5' };
    },
    async listRuntimePreparations() {
      return { preparations: [] };
    },
    async retryRuntimePreparation() {
      return { ok: true };
    },
    async approveRuntime(version) {
      return { desktopVersion: version };
    },
    async materialize(username) {
      return state.homes.get(username)!;
    },
    async getEntry(username) {
      state.entryCalls.push(username);
      const url = state.entries.get(username);
      if (!url) return null;
      return { url };
    },
    async pluginAction(username) {
      return state.homes.get(username)!;
    },
    async sweepUnpublishedPlugin() {},
    async listInstalledPlugins() {
      return { plugins: [] };
    },
  };
}

describe('/api/cloud-homes/me/entry', () => {
  const app = Fastify();
  const headers = { authorization: 'Bearer t' };

  beforeAll(async () => {
    setCloudHostClient(mockClient());
    await app.register(cloudHomeUserRoutes);
    await app.ready();
  });

  beforeEach(() => {
    state.session = null;
    state.homes.clear();
    state.entries.clear();
    state.entryCalls = [];
    state.nextPort = 18080;
    state.homes.set('alice', {
      username: 'alice',
      port: 18080,
      status: 'running',
      entryReady: true,
      runningVersion: '0.2.2-rc.5',
      provisionedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    state.homes.set('bob', {
      username: 'bob',
      port: 18081,
      status: 'running',
      entryReady: true,
      runningVersion: '0.2.2-rc.5',
      provisionedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    state.entries.set('alice', 'http://192.168.1.10:18080/?token=alice-official');
    state.entries.set('bob', 'http://192.168.1.10:18081/?token=bob-official');
  });

  it('未登录 401', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/cloud-homes/me/entry' });
    expect(res.statusCode).toBe(401);
    expect(state.entryCalls).toHaveLength(0);
  });

  it('登录账号只查自己的 home；url 的 port 与 token 属于自己', async () => {
    state.session = { username: 'alice', role: 'user' };
    const res = await app.inject({
      method: 'GET',
      url: '/api/cloud-homes/me/entry',
      headers,
    });
    expect(res.statusCode).toBe(200);
    expect(state.entryCalls).toEqual(['alice']);
    const body = res.json() as { url: string };
    const u = new URL(body.url);
    expect(u.port).toBe('18080');
    expect(u.searchParams.get('token')).toBe('alice-official');
    expect(body.url).not.toContain('/api/');
  });

  it('无 home 或未捕获令牌 404', async () => {
    state.session = { username: 'carol', role: 'user' };
    const res = await app.inject({
      method: 'GET',
      url: '/api/cloud-homes/me/entry',
      headers,
    });
    expect(res.statusCode).toBe(404);
    expect(state.entryCalls).toEqual(['carol']);
  });

  it('监督进程无法交接（getEntry null）时 404 而非 500', async () => {
    state.session = { username: 'alice', role: 'user' };
    state.entries.delete('alice');
    const res = await app.inject({
      method: 'GET',
      url: '/api/cloud-homes/me/entry',
      headers,
    });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: 'not_found' });
  });

  it('同一账号两次请求监督进程用同一用户名', async () => {
    state.session = { username: 'alice', role: 'user' };
    await app.inject({ method: 'GET', url: '/api/cloud-homes/me/entry', headers });
    await app.inject({ method: 'GET', url: '/api/cloud-homes/me/entry', headers });
    expect(state.entryCalls).toEqual(['alice', 'alice']);
    const u1 = new URL(state.entries.get('alice')!);
    expect(u1.port).toBe('18080');
  });

  it('登录 bob 时 port 与 alice 不同', async () => {
    state.session = { username: 'bob', role: 'user' };
    const res = await app.inject({
      method: 'GET',
      url: '/api/cloud-homes/me/entry',
      headers,
    });
    const body = res.json() as { url: string };
    expect(new URL(body.url).port).toBe('18081');
    expect(state.entryCalls).toEqual(['bob']);
  });
});
