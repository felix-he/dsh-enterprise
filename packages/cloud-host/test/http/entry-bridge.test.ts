/**
 * @file 同站桥页 HTTP
 * @desc GET /entry-bridge 不要求 Bearer；其余路由仍 401。
 * @author felix-he
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { CloudHomeSupervisor } from '../../src/homes/supervisor.js';
import { buildSupervisorApp } from '../../src/http/api-server.js';

const stubSupervisor = {
  list: async () => [],
} as unknown as CloudHomeSupervisor;

describe('GET /entry-bridge', () => {
  const appPromise = buildSupervisorApp({
    listenHost: '127.0.0.1',
    listenPort: 3921,
    token: 'supervisor-test-token',
    supervisor: stubSupervisor,
  });

  beforeAll(async () => {
    const app = await appPromise;
    await app.ready();
  });

  it('无 Authorization 时 200，正文含 hostname 校验与失败文案', async () => {
    const app = await appPromise;
    const res = await app.inject({ method: 'GET', url: '/entry-bridge' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.payload).toContain('location.hostname');
    expect(res.payload).toContain('无法打开该云 home');
    expect(res.payload).not.toMatch(/supervisor-test-token/);
  });

  it('无 Authorization 的 GET /homes 仍为 401', async () => {
    const app = await appPromise;
    const res = await app.inject({ method: 'GET', url: '/homes' });
    expect(res.statusCode).toBe(401);
  });
});
