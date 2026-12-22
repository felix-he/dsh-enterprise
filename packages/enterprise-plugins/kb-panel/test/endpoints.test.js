/**
 * @file KB 面板十路 endpoint 分发单测
 * @desc mock fetch + 临时凭据/config，合成中文样本，无真实 vault 内容。覆盖 status、
 *   listVaults/tree/doc/search/resolve/asset、投稿三接口、请求构造（URL/Bearer/路径编码）、
 *   错误映射全表、401 自愈与无 KCT 引导态。
 * @author felix-he
 */
/* global Response, AbortController */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createConfigReader } from '../lib/kct.js';
import { createKbHandler, kbGateway } from '../lib/endpoints.js';
import { mapStatusError } from '../lib/api.js';

const KCT = 'kct-合成样本令牌';
const KCT_B = 'kct-合成样本令牌-换发';
/** 中文 vaultId，覆盖编码路径 */
const VAULT = 'kb-甲';
/** 去尾斜杠后基址（config.json 写入带尾斜杠形态，同时验证防御性处理） */
const BASE = 'https://kb.example.com';

let root;
let home;
let entDir;
let credPath;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'kb-panel-endpoints-'));
  home = join(root, 'home');
  entDir = join(root, 'ent');
  mkdirSync(home);
  mkdirSync(entDir);
  writeFileSync(
    join(home, '.credentials.yaml'),
    `version: 1\nrefs:\n  ENTERPRISE_KB: ${KCT}\n`,
    'utf8',
  );
  writeFileSync(join(entDir, 'config.json'), JSON.stringify({ serverUrl: `${BASE}/` }), 'utf8');
  credPath = join(home, '.credentials.yaml');
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

function makeHandler(fetchImpl) {
  const config = createConfigReader({ env: { DSH_HOME: home, DSH_ENT_DIR: entDir } });
  return createKbHandler({ config, fetchImpl });
}

const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** 首次调用的请求断言便捷取值 */
function firstCall(fetchImpl) {
  const [url, init] = fetchImpl.mock.calls[0];
  return { url, headers: init.headers, signal: init.signal };
}

describe('status（门控探测，零网络请求）', () => {
  it('有 KCT → ready:true / expiresAt:null，不发请求', async () => {
    const fetchImpl = vi.fn();
    const r = await makeHandler(fetchImpl)('status', {});
    expect(r).toEqual({ ok: true, value: { ready: true, expiresAt: null } });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('无 KCT（无凭据文件）→ ready:false，永不报错', async () => {
    const emptyHome = join(root, 'home-empty');
    const config = createConfigReader({ env: { DSH_HOME: emptyHome, DSH_ENT_DIR: entDir } });
    const handler = createKbHandler({ config, fetchImpl: vi.fn() });
    const r = await handler('status', {});
    expect(r).toEqual({ ok: true, value: { ready: false, expiresAt: null } });
  });
});

describe('六数据端点请求构造（URL / 头 / 编码）', () => {
  it('listVaults → GET /api/kb/vaults + Bearer KCT，body 透传', async () => {
    const body = { vaults: [{ vaultId: VAULT, displayName: '示例科技知识库', docCount: 3 }] };
    const fetchImpl = vi.fn(async () => jsonResponse(body));
    const r = await makeHandler(fetchImpl)('listVaults', {});
    const { url, headers } = firstCall(fetchImpl);
    expect(url).toBe(`${BASE}/api/kb/vaults`);
    expect(headers.authorization).toBe(`Bearer ${KCT}`);
    expect(r).toEqual({ ok: true, value: body });
  });

  it('tree → /tree，中文 vaultId 经 encodeURIComponent 编码', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ vaultId: VAULT, tree: { name: '根', children: [] } }),
    );
    const r = await makeHandler(fetchImpl)('tree', { vaultId: VAULT });
    expect(firstCall(fetchImpl).url).toBe(
      `${BASE}/api/kb/vaults/${encodeURIComponent(VAULT)}/tree`,
    );
    expect(r.ok).toBe(true);
    expect(r.value.tree.name).toBe('根');
  });

  it('doc → 逐段编码、"/" 分隔符保留（中文段不落明文、分隔符不转义）', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ path: '30-技术能力/能力-视觉质检.md', title: '能力-视觉质检' }),
    );
    const path = '30-技术能力/能力-视觉质检.md';
    const r = await makeHandler(fetchImpl)('doc', { vaultId: VAULT, path });
    const { url } = firstCall(fetchImpl);
    /** 硬编码期望串：kb-甲 → kb-%E7%94%B2；两段各自百分号编码、"/" 保留 */
    expect(url).toBe(
      `${BASE}/api/kb/vaults/kb-%E7%94%B2/docs/30-%E6%8A%80%E6%9C%AF%E8%83%BD%E5%8A%9B/%E8%83%BD%E5%8A%9B-%E8%A7%86%E8%A7%89%E8%B4%A8%E6%A3%80.md`,
    );
    expect(url.includes('%2F')).toBe(false);
    expect(url.includes('技术')).toBe(false);
    expect(r.ok).toBe(true);
    expect(r.value.title).toBe('能力-视觉质检');
  });

  it('doc 拒绝空段 / "." / ".." 段（不发请求）', async () => {
    const fetchImpl = vi.fn();
    const handler = makeHandler(fetchImpl);
    for (const path of ['a//b', 'a/../b', './a', 'a/.', '..']) {
      const r = await handler('doc', { vaultId: VAULT, path });
      expect(r.ok).toBe(false);
      expect(r.error.code).toBe('kb/bad-request');
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('search → ?q=&limit=，中文 q 经 URLSearchParams 编码，limit 缺省 10', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ vaultId: VAULT, query: '视觉质检', results: [] }),
    );
    const r = await makeHandler(fetchImpl)('search', { vaultId: VAULT, q: '视觉质检' });
    const { url } = firstCall(fetchImpl);
    expect(url).toBe(
      `${BASE}/api/kb/vaults/kb-%E7%94%B2/search?q=%E8%A7%86%E8%A7%89%E8%B4%A8%E6%A3%80&limit=10`,
    );
    expect(r.value.query).toBe('视觉质检');
  });

  it('search 显式 limit 透传，非法 limit/空 q 本地拒绝', async () => {
    const ok = vi.fn(async () => jsonResponse({ results: [] }));
    const handler = makeHandler(ok);
    await handler('search', { vaultId: VAULT, q: '架构', limit: 25 });
    expect(firstCall(ok).url).toContain('limit=25');
    for (const payload of [
      { vaultId: VAULT, q: '' },
      { vaultId: VAULT, q: ' '.repeat(4) },
      { vaultId: VAULT, q: '架构', limit: 51 },
      { vaultId: VAULT, q: '架构', limit: 'x' },
    ]) {
      const r = await handler('search', payload);
      expect(r.ok).toBe(false);
      expect(r.error.code).toBe('kb/bad-request');
    }
  });

  it('submissionStats → GET /api/kb/submissions/stats', async () => {
    const body = {
      byVault: [
        { vaultId: VAULT, displayName: '示例', total: 2, pending: 1, approved: 1, rejected: 0 },
      ],
    };
    const fetchImpl = vi.fn(async () => jsonResponse(body));
    const r = await makeHandler(fetchImpl)('submissionStats', {});
    expect(firstCall(fetchImpl).url).toBe(`${BASE}/api/kb/submissions/stats`);
    expect(r.value).toEqual(body);
  });

  it('submissionList → limit/offset 与 vaultId 查询', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ total: 1, submissions: [{ id: 's-1', vaultId: VAULT, status: 'pending' }] }),
    );
    const r = await makeHandler(fetchImpl)('submissionList', {
      vaultId: VAULT,
      limit: 50,
      offset: 0,
    });
    const url = firstCall(fetchImpl).url;
    expect(url).toContain('/api/kb/submissions?');
    expect(url).toContain(`vaultId=${encodeURIComponent(VAULT)}`);
    expect(url).toContain('limit=50');
    expect(url).toContain('offset=0');
    expect(r.value.total).toBe(1);
  });

  it('submissionDetail → GET /api/kb/submissions/:id', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ id: 's-1', vaultId: VAULT, status: 'pending', content: '# hi' }),
    );
    const r = await makeHandler(fetchImpl)('submissionDetail', { id: 's-1' });
    expect(firstCall(fetchImpl).url).toBe(`${BASE}/api/kb/submissions/s-1`);
    expect(r.value.content).toBe('# hi');
  });

  it('resolve → ?ref= 编码下发', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ path: '30-技术能力/能力-视觉质检.md', kind: 'doc' }),
    );
    const ref = '能力-视觉质检';
    const r = await makeHandler(fetchImpl)('resolve', { vaultId: VAULT, ref });
    expect(firstCall(fetchImpl).url).toBe(
      `${BASE}/api/kb/vaults/kb-%E7%94%B2/resolve?ref=${encodeURIComponent(ref)}`,
    );
    expect(r.value).toEqual({ path: '30-技术能力/能力-视觉质检.md', kind: 'doc' });
  });

  it('signal 透传给 fetch（面板取消请求链路）', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ vaults: [] }));
    const ac = new AbortController();
    await makeHandler(fetchImpl)('listVaults', {}, ac.signal);
    expect(firstCall(fetchImpl).signal).toBe(ac.signal);
  });
});

describe('asset 字节附件形态', () => {
  it('2xx 二进制 → value 占位 null + attachments [{ path: ["bytes"], bytes }]，mime 取 Content-Type', async () => {
    const payload = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
    const fetchImpl = vi.fn(
      async () => new Response(payload, { status: 200, headers: { 'content-type': 'image/png' } }),
    );
    const r = await makeHandler(fetchImpl)('asset', {
      vaultId: VAULT,
      path: '40-方案/示意图-产线.png',
    });
    const { url } = firstCall(fetchImpl);
    expect(url).toBe(
      `${BASE}/api/kb/vaults/kb-%E7%94%B2/assets/40-%E6%96%B9%E6%A1%88/%E7%A4%BA%E6%84%8F%E5%9B%BE-%E4%BA%A7%E7%BA%BF.png`,
    );
    /** 附件契约：value 内附件位为 null 占位，二进制走 attachments（客户端半按 path 还原） */
    expect(r.ok).toBe(true);
    expect(r.value).toEqual({ mime: 'image/png', bytes: null });
    expect(r.attachments).toHaveLength(1);
    expect(r.attachments[0].path).toEqual(['bytes']);
    expect(r.attachments[0].bytes).toBeInstanceOf(Uint8Array);
    expect(Array.from(r.attachments[0].bytes)).toEqual(Array.from(payload));
  });

  it('asset 非 2xx（413 超限）→ 错误映射，无 value/attachments', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ error: 'asset_too_large' }, 413));
    const r = await makeHandler(fetchImpl)('asset', {
      vaultId: VAULT,
      path: '40-方案/超大视频.mp4',
    });
    expect(r).toEqual({
      ok: false,
      error: { code: 'kb/too-large', message: '附件超出大小上限，未下发' },
    });
  });
});

describe('错误映射全表（透传语义）', () => {
  it.each([
    [401, 'kb/auth-expired', 'KB 凭据已过期或未就绪，请重新运行 dsh-ent start 刷新'],
    [403, 'kb/forbidden', '该 vault 未授权（凭据快照内无此知识库）'],
    [404, 'kb/not-found', '资源不存在或 vault 索引未就绪'],
    [413, 'kb/too-large', '附件超出大小上限，未下发'],
    [503, 'kb/unavailable', '审计通道不可用，结果未下发'],
  ])('HTTP %s → %s', (status, code, message) => {
    expect(mapStatusError(status, { error: 'any' })).toEqual({ code, message });
  });

  it.each([
    [400, { error: 'invalid_path' }, 'KB 请求失败（HTTP 400：invalid_path）'],
    [500, null, 'KB 请求失败（HTTP 500）'],
  ])('其他状态 HTTP %s → kb/network', (status, body, message) => {
    expect(mapStatusError(status, body)).toEqual({ code: 'kb/network', message });
  });

  it.each([
    [401, 'kb/auth-expired'],
    [403, 'kb/forbidden'],
    [404, 'kb/not-found'],
    [413, 'kb/too-large'],
    [503, 'kb/unavailable'],
    [400, 'kb/network'],
  ])('经 handler 透传：HTTP %s → %s', async (status, code) => {
    const fetchImpl = vi.fn(async () => jsonResponse({ error: 'synthetic' }, status));
    const r = await makeHandler(fetchImpl)('tree', { vaultId: VAULT });
    expect(r.ok).toBe(false);
    expect(r.error.code).toBe(code);
    expect(typeof r.error.message).toBe('string');
    expect(r.error.message.length).toBeGreaterThan(0);
  });

  it('网络异常 → kb/network，message 含简要原因且绝不含 KCT / URL 细节', async () => {
    const fetchImpl = vi.fn(async () => {
      throw Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    });
    const r = await makeHandler(fetchImpl)('listVaults', {});
    expect(r.ok).toBe(false);
    expect(r.error.code).toBe('kb/network');
    expect(r.error.message).toContain('ECONNREFUSED');
    expect(r.error.message).not.toContain(KCT);
    expect(r.error.message).not.toContain(BASE);
  });

  it('网络异常无 cause → 回退 err.name 作简要原因', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    const r = await makeHandler(fetchImpl)('listVaults', {});
    expect(r.error.code).toBe('kb/network');
    expect(r.error.message).toContain('TypeError');
  });

  it('2xx 但非 JSON → kb/network（响应格式异常）', async () => {
    const fetchImpl = vi.fn(async () => new Response('<html>网关裸页</html>', { status: 200 }));
    const r = await makeHandler(fetchImpl)('listVaults', {});
    expect(r).toEqual({
      ok: false,
      error: { code: 'kb/network', message: 'KB 响应格式异常（非 JSON）' },
    });
  });

  it('非 JSON 错误体（网关裸 502 页）→ 仅按状态码映射', async () => {
    const fetchImpl = vi.fn(async () => new Response('Bad Gateway', { status: 502 }));
    const r = await makeHandler(fetchImpl)('listVaults', {});
    expect(r.error).toEqual({ code: 'kb/network', message: 'KB 请求失败（HTTP 502）' });
  });

  it('无 KCT → 六数据端点统一引导态（kb/auth-expired），不发请求', async () => {
    const emptyHome = join(root, 'home-empty2');
    const config = createConfigReader({ env: { DSH_HOME: emptyHome, DSH_ENT_DIR: entDir } });
    const fetchImpl = vi.fn();
    const handler = createKbHandler({ config, fetchImpl });
    for (const endpoint of [
      'listVaults',
      'tree',
      'doc',
      'search',
      'asset',
      'resolve',
      'submissionStats',
      'submissionList',
      'submissionDetail',
    ]) {
      const r = await handler(endpoint, {
        vaultId: VAULT,
        path: 'a.md',
        q: '架构',
        ref: 'a',
        id: 'sub-1',
      });
      expect(r).toEqual({
        ok: false,
        error: {
          code: 'kb/auth-expired',
          message: 'KB 凭据已过期或未就绪，请重新运行 dsh-ent start 刷新',
        },
      });
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('serverUrl 未配置 → kb/network（企业壳安装态提示）', async () => {
    /** 无 DSH_ENT_DIR，root 下也无 config.json */
    const config = createConfigReader({ env: { DSH_HOME: home } });
    const handler = createKbHandler({ config, fetchImpl: vi.fn() });
    const r = await handler('listVaults', {});
    expect(r.ok).toBe(false);
    expect(r.error.code).toBe('kb/network');
    expect(r.error.message).toContain('企业服务地址未配置');
  });

  it('401 后置回凭据缓存：重跑 start 换发新 KCT 无需重启即自愈', async () => {
    let call = 0;
    const fetchImpl = vi.fn(async () => {
      call += 1;
      return call === 1
        ? jsonResponse({ error: 'unauthorized' }, 401)
        : jsonResponse({
            vaults: [{ vaultId: VAULT, displayName: '示例科技知识库', docCount: 0 }],
          });
    });
    const config = createConfigReader({ env: { DSH_HOME: home, DSH_ENT_DIR: entDir } });
    const handler = createKbHandler({ config, fetchImpl });
    const r1 = await handler('listVaults', {});
    expect(r1).toEqual({
      ok: false,
      error: {
        code: 'kb/auth-expired',
        message: 'KB 凭据已过期或未就绪，请重新运行 dsh-ent start 刷新',
      },
    });
    /** 模拟用户重跑 dsh-ent start：凭据文件被换发覆盖 */
    writeFileSync(credPath, `version: 1\nrefs:\n  ENTERPRISE_KB: ${KCT_B}\n`, 'utf8');
    const r2 = await handler('listVaults', {});
    expect(r2.ok).toBe(true);
    expect(fetchImpl.mock.calls[1][1].headers.authorization).toBe(`Bearer ${KCT_B}`);
  });
});

describe('分发器', () => {
  it('未知 endpoint / 原型链名 → kb/unknown-endpoint，不外抛', async () => {
    const handler = makeHandler(vi.fn());
    for (const endpoint of ['nope', 'constructor', '__proto__', '', null, 42]) {
      const r = await handler(endpoint, {});
      expect(r.ok).toBe(false);
      expect(r.error.code).toBe('kb/unknown-endpoint');
    }
  });

  it('payload 缺失 / 缺必填字段 → kb/bad-request，不发请求', async () => {
    const fetchImpl = vi.fn();
    const handler = makeHandler(fetchImpl);
    expect((await handler('tree', null)).error.code).toBe('kb/bad-request');
    expect((await handler('doc', { vaultId: VAULT })).error.code).toBe('kb/bad-request');
    expect((await handler('asset', { path: 'a.png' })).error.code).toBe('kb/bad-request');
    expect((await handler('resolve', { vaultId: VAULT })).error.code).toBe('kb/bad-request');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

/**
 * 通道网关单测（Connection Fetch 路由形态）：client-request envelope 解析 → 按 payload.method
 * 分发 → server-response envelope 回包（含 asset 的 multipart 字节附件形态）；非法请求的
 * HTTP 语义响应（404/415/400/gateway-bad-request）。handler 用桩函数隔离十路网络路径。
 */
/* global Request, Blob */

const GATEWAY_URL = 'http://dsh.internal/api/kb-panel';

const envelopeRequest = (payload, { method = 'POST', contentType = 'application/json' } = {}) =>
  new Request(GATEWAY_URL, {
    method,
    headers: { 'content-type': contentType },
    body: JSON.stringify(payload),
  });

const okHandler = vi.fn(async (method, args) => ({ ok: true, value: { method, args } }));

describe('通道网关 kbGateway（fetch.register 形态）', () => {
  it('合法 client-request → handler 收到 (payload.method, payload.args)，回 server-response envelope', async () => {
    const res = await kbGateway(
      envelopeRequest({
        type: 'client-request',
        rpcId: 'r-1',
        method: 'kb-panel',
        payload: { method: 'listVaults', args: { x: 1 } },
      }),
      okHandler,
    );
    expect(res.status).toBe(200);
    expect(okHandler).toHaveBeenCalledWith('listVaults', { x: 1 }, expect.anything());
    const body = await res.json();
    expect(body).toEqual({
      type: 'server-response',
      rpcId: 'r-1',
      result: { ok: true, value: { method: 'listVaults', args: { x: 1 } } },
    });
  });

  it('payload 缺省 → handler 收到空 args 与 undefined method（分发器自行收敛）', async () => {
    const handler = vi.fn(async () => ({
      ok: false,
      error: { code: 'kb/unknown-endpoint', message: 'x' },
    }));
    const res = await kbGateway(
      envelopeRequest({ type: 'client-request', rpcId: 'r-2', method: 'kb-panel' }),
      handler,
    );
    expect(handler).toHaveBeenCalledWith(undefined, {}, expect.anything());
    const body = await res.json();
    expect(body.result.ok).toBe(false);
    expect(body.result.error.code).toBe('kb/unknown-endpoint');
  });

  it('ok:false 结果 → envelope 错误透传（面板按 code 分流，不整段 HTTP 报错）', async () => {
    const handler = vi.fn(async () => ({
      ok: false,
      error: { code: 'kb/auth-expired', message: '凭据过期' },
    }));
    const res = await kbGateway(
      envelopeRequest({ type: 'client-request', rpcId: 'r-3', method: 'kb-panel', payload: {} }),
      handler,
    );
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.result).toEqual({
      ok: false,
      error: { code: 'kb/auth-expired', message: '凭据过期' },
    });
  });

  it('带字节附件（asset）→ multipart 响应：metadata envelope + bytes part，二进制不经 JSON base64', async () => {
    const bytes = new Uint8Array([1, 2, 3, 250]);
    const handler = vi.fn(async () => ({
      ok: true,
      value: { mime: 'image/png', bytes: null },
      attachments: [{ path: ['bytes'], bytes }],
    }));
    const res = await kbGateway(
      envelopeRequest({
        type: 'client-request',
        rpcId: 'r-4',
        method: 'kb-panel',
        payload: { method: 'asset' },
      }),
      handler,
    );
    expect(res.headers.get('content-type')).toContain('multipart/form-data');
    const form = await res.formData();
    const metadata = JSON.parse(form.get('metadata'));
    expect(metadata.type).toBe('server-response');
    expect(metadata.rpcId).toBe('r-4');
    expect(metadata.result.value).toEqual({ mime: 'image/png', bytes: null });
    expect(metadata.attachments).toEqual([{ path: ['bytes'], codec: 'bytes', part: 'bytes-0' }]);
    const part = form.get('bytes-0');
    expect(part).toBeInstanceOf(Blob);
    expect(new Uint8Array(await part.arrayBuffer())).toEqual(bytes);
  });

  it('envelope 字段缺失/类型不符 → gateway/bad-request envelope（不外抛）', async () => {
    const handler = vi.fn();
    for (const bad of [
      { type: 'other', rpcId: 'r', method: 'kb-panel' },
      { type: 'client-request', method: 'kb-panel' },
      { type: 'client-request', rpcId: 'r', method: 42 },
      null,
    ]) {
      const res = await kbGateway(envelopeRequest(bad), handler);
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.type).toBe('server-response');
      expect(body.result.error.code).toBe('gateway/bad-request');
    }
    expect(handler).not.toHaveBeenCalled();
  });

  it('非 POST 方法或路径不符 → 404；content-type 非 JSON → 415；body 非 JSON → 400', async () => {
    const handler = vi.fn();
    const get = new Request(GATEWAY_URL, { method: 'GET' });
    expect((await kbGateway(get, handler)).status).toBe(404);
    const wrongPath = new Request('http://dsh.internal/api/kb-panel-x', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect((await kbGateway(wrongPath, handler)).status).toBe(404);
    const textType = envelopeRequest({}, { contentType: 'text/plain' });
    expect((await kbGateway(textType, handler)).status).toBe(415);
    const badJson = new Request(GATEWAY_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{oops',
    });
    expect((await kbGateway(badJson, handler)).status).toBe(400);
    expect(handler).not.toHaveBeenCalled();
  });
});
