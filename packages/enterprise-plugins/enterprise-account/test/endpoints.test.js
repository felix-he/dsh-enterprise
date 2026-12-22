// 企业账号身份端点：只读 JSON、响应无令牌字段、缺失文件空值、网关 envelope
/* global Request */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import { createEnterpriseAccountHandler, enterpriseAccountGateway } from '../lib/endpoints.js';

let dir;

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

function newHome() {
  dir = join(tmpdir(), `ent-acct-${Date.now()}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

describe('createEnterpriseAccountHandler', () => {
  it('文件缺失 → 双空', async () => {
    const home = newHome();
    const h = createEnterpriseAccountHandler({ dshHome: home });
    const r = await h('get', {});
    expect(r).toEqual({ ok: true, value: { username: '', displayName: '' } });
  });

  it('只回 username / displayName（忽略 token 等字段）', async () => {
    const home = newHome();
    writeFileSync(
      join(home, 'enterprise-account.json'),
      `${JSON.stringify({ username: 'u1', displayName: 'U One', token: 'secret' })}\n`,
      'utf8',
    );
    const h = createEnterpriseAccountHandler({ dshHome: home });
    const r = await h('get', {});
    expect(r.ok).toBe(true);
    expect(r.value).toEqual({ username: 'u1', displayName: 'U One' });
    expect(r.value.token).toBeUndefined();
  });

  it('未知 method → ok:false', async () => {
    const h = createEnterpriseAccountHandler({ dshHome: newHome() });
    const r = await h('noop', {});
    expect(r.ok).toBe(false);
  });
});

describe('enterpriseAccountGateway', () => {
  it('POST envelope get → server-response', async () => {
    const home = newHome();
    writeFileSync(
      join(home, 'enterprise-account.json'),
      `${JSON.stringify({ username: 'a', displayName: null })}\n`,
      'utf8',
    );
    const handler = createEnterpriseAccountHandler({ dshHome: home });
    const req = new Request('http://local/api/enterprise-account', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'client-request',
        rpcId: '1',
        method: 'rpc',
        payload: { method: 'get', args: {} },
      }),
    });
    const res = await enterpriseAccountGateway(req, handler);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.type).toBe('server-response');
    expect(body.result).toEqual({ ok: true, value: { username: 'a', displayName: '' } });
  });

  it('GET → 404', async () => {
    const res = await enterpriseAccountGateway(
      new Request('http://local/api/enterprise-account', { method: 'GET' }),
      createEnterpriseAccountHandler({ dshHome: newHome() }),
    );
    expect(res.status).toBe(404);
  });
});
