// 市场面板端点分发单测（mock browse / detail / install 注入，不发网络）：
// 覆盖——browse / detail 方法透传（dshHome / keyword / id / 成功与失败两形态映射）、
// install 透传与失败收敛 / confirmRequired 透传、installProgress 进度槽三态流转与
// 分相位（download 字节事实 / install CLI 相位 + line 末行；字节字段不残留）、未知 method
// 与意外异常收敛不外抛、通道网关四路（404 / 415 / 400 / envelope 非法收敛）与
// server-response envelope 成功/失败两形态（纯 JSON，无 multipart 面——市场无二进制端点）。
/* global Request */
import { describe, expect, it, vi } from 'vitest';
import { createMarketHandler, marketGateway } from '../lib/endpoints.js';

const DSH_HOME = '/synthetic/dsh-home';

// 合成成功目录样本（字段形态对齐域层 decorateCatalog 输出）
const CATALOG = {
  ok: true,
  value: {
    entries: [
      {
        type: 'skill',
        name: '质检技能',
        latestVersion: '1.0.0',
        sizeBytes: 12,
        installed: true,
        installedVersion: '1.0.0',
      },
      {
        type: 'plugin',
        name: '@x/p2',
        latestVersion: '0.2.0',
        sizeBytes: 34,
        installed: true,
        installedVersion: '0.1.0',
        upgradable: true,
      },
    ],
    orphaned: [{ name: '已下架技能', installedVersion: '0.9.0' }],
    note: '合成 note 样本',
  },
};

// 合成详情样本（字段形态对齐域层 decorateEntryDetail 输出）
const DETAIL = {
  ok: true,
  value: {
    entry: {
      id: 'ext-1',
      type: 'skill',
      name: '质检技能',
      versions: [
        {
          version: '1.1.0',
          status: 'published',
          sha256: 'a1b2c3',
          size: 34,
          createdAt: '2026-01-02T00:00:00.000Z',
          origin: 'original',
        },
      ],
    },
    installed: true,
    installedVersion: '1.0.0',
    latestVersion: '1.1.0',
    upgradable: true,
    collision: { kind: 'market', priorVersion: '1.0.0' },
  },
};

describe('browse 分发器', () => {
  it('成功 → 域层 value 原样透传（entries / orphaned / note）', async () => {
    const browse = vi.fn(async () => CATALOG);
    const r = await createMarketHandler({ browse, dshHome: DSH_HOME })('browse', {});
    expect(r).toEqual({ ok: true, value: CATALOG.value });
  });

  it('dshHome 缺省取注入值并透传给域层；keyword 字符串透传、非字符串剔除', async () => {
    const browse = vi.fn(async () => CATALOG);
    const handler = createMarketHandler({ browse, dshHome: DSH_HOME });
    await handler('browse', { keyword: '质检' });
    expect(browse).toHaveBeenCalledWith({
      dshHome: DSH_HOME,
      keyword: '质检',
      profile: 'desktop',
    });
    await handler('browse', { keyword: 42 });
    expect(browse).toHaveBeenLastCalledWith({
      dshHome: DSH_HOME,
      keyword: undefined,
      profile: 'desktop',
    });
    await handler('browse', {});
    expect(browse).toHaveBeenLastCalledWith({
      dshHome: DSH_HOME,
      keyword: undefined,
      profile: 'desktop',
    });
  });

  it('域层失败（顶层 message 形态）→ 收敛为 error 对象（market/network）', async () => {
    const browse = vi.fn(async () => ({
      ok: false,
      message: '企业服务不可达，请稍后重试或联系管理员',
    }));
    const r = await createMarketHandler({ browse, dshHome: DSH_HOME })('browse', {});
    expect(r).toEqual({
      ok: false,
      error: {
        code: 'market/network',
        message: '企业服务不可达，请稍后重试或联系管理员',
        details: {},
      },
    });
  });

  it('未知 method / 原型链名 → market/unknown-endpoint，不外抛', async () => {
    const browse = vi.fn();
    const handler = createMarketHandler({ browse, dshHome: DSH_HOME });
    for (const method of ['nope', 'constructor', '__proto__', '', null, 42]) {
      const r = await handler(method, {});
      expect(r.ok).toBe(false);
      expect(r.error.code).toBe('market/unknown-endpoint');
    }
    expect(browse).not.toHaveBeenCalled();
  });

  it('域层抛异常 → 收敛 ok:false 不外抛', async () => {
    const browse = vi.fn(async () => {
      throw new Error('boom');
    });
    const r = await createMarketHandler({ browse, dshHome: DSH_HOME })('browse', {});
    expect(r.ok).toBe(false);
    expect(r.error.code).toBe('market/network');
  });
});

describe('detail 分发器', () => {
  it('成功 → 域层 value 原样透传', async () => {
    const detail = vi.fn(async () => DETAIL);
    const r = await createMarketHandler({ detail, dshHome: DSH_HOME })('detail', { id: 'ext-1' });
    expect(r).toEqual({ ok: true, value: DETAIL.value });
  });

  it('dshHome 缺省取注入值并透传给域层；id 字符串透传、非字符串剔除', async () => {
    const detail = vi.fn(async () => DETAIL);
    const handler = createMarketHandler({ detail, dshHome: DSH_HOME });
    await handler('detail', { id: 'ext-1' });
    expect(detail).toHaveBeenCalledWith({
      dshHome: DSH_HOME,
      id: 'ext-1',
      profile: 'desktop',
    });
    await handler('detail', { id: 42 });
    expect(detail).toHaveBeenLastCalledWith({
      dshHome: DSH_HOME,
      id: undefined,
      profile: 'desktop',
    });
    await handler('detail', {});
    expect(detail).toHaveBeenLastCalledWith({
      dshHome: DSH_HOME,
      id: undefined,
      profile: 'desktop',
    });
  });

  it('域层失败（顶层 message 形态）→ 收敛为 error 对象（market/network）', async () => {
    const detail = vi.fn(async () => ({
      ok: false,
      message: '条目详情拉取失败（HTTP 404），请联系管理员',
    }));
    const r = await createMarketHandler({ detail, dshHome: DSH_HOME })('detail', { id: 'ext-x' });
    expect(r).toEqual({
      ok: false,
      error: {
        code: 'market/network',
        message: '条目详情拉取失败（HTTP 404），请联系管理员',
        details: {},
      },
    });
  });
});

describe('install 分发器', () => {
  // 合成安装结果样本（字段形态对齐域层 installExtension 技能结果输出）
  const INSTALL_RESULT = {
    type: 'skill',
    name: '质检技能',
    version: '1.1.0',
    result: 'upgraded',
    previousVersion: '1.0.0',
    sha256: 'a1b2c3',
    sizeBytes: 34,
  };

  it('成功 → 域层 value 原样透传（安装结果形态）；onProgress 注入为函数', async () => {
    const install = vi.fn(async () => ({ ok: true, value: INSTALL_RESULT }));
    const handler = createMarketHandler({ install, dshHome: DSH_HOME });
    const r = await handler('install', { name: '质检技能' });
    expect(r).toEqual({ ok: true, value: INSTALL_RESULT });
    expect(install).toHaveBeenCalledTimes(1);
    const opts = install.mock.calls[0][0];
    expect(opts.dshHome).toBe(DSH_HOME);
    expect(opts.name).toBe('质检技能');
    expect(opts.type).toBeUndefined();
    expect(opts.confirm).toBeUndefined();
    expect(typeof opts.onProgress).toBe('function');
  });

  it('args 透传：name trim / type / confirm 原样；dshHome 取注入值', async () => {
    const install = vi.fn(async () => ({ ok: true, value: INSTALL_RESULT }));
    const handler = createMarketHandler({ install, dshHome: DSH_HOME });
    await handler('install', { name: '  质检技能  ', type: 'skill', confirm: true });
    expect(install).toHaveBeenCalledWith({
      dshHome: DSH_HOME,
      name: '质检技能',
      type: 'skill',
      confirm: true,
      profile: 'desktop',
      onProgress: expect.any(Function),
    });
  });

  it('confirmRequired 形态原样透传（域层判定为本机状态唯一权威）', async () => {
    const confirmRequired = {
      confirmRequired: true,
      type: 'skill',
      name: '质检技能',
      version: '1.1.0',
      message:
        '目标位置已存在本机自建技能「质检技能」（非市场安装）。继续安装将清空重建该目录，本机内容将丢失且无法找回。',
    };
    const install = vi.fn(async () => ({ ok: true, value: confirmRequired }));
    const r = await createMarketHandler({ install, dshHome: DSH_HOME })('install', {
      name: '质检技能',
    });
    expect(r).toEqual({ ok: true, value: confirmRequired });
    expect(r.value.message).toContain('本机内容将丢失且无法找回');
  });

  it('域层失败（顶层 message 形态）→ 收敛 error 对象（market/install）', async () => {
    const install = vi.fn(async () => ({
      ok: false,
      message: '企业服务不可达，请稍后重试或联系管理员',
    }));
    const r = await createMarketHandler({ install, dshHome: DSH_HOME })('install', {
      name: '质检技能',
    });
    expect(r).toEqual({
      ok: false,
      error: {
        code: 'market/install',
        message: '企业服务不可达，请稍后重试或联系管理员',
        details: {},
      },
    });
  });

  it('name 缺失/非字符串/空白 → market/install 错误，不触域层', async () => {
    const install = vi.fn();
    const handler = createMarketHandler({ install, dshHome: DSH_HOME });
    for (const args of [{}, { name: undefined }, { name: 42 }, { name: '   ' }]) {
      const r = await handler('install', args);
      expect(r.ok).toBe(false);
      expect(r.error.code).toBe('market/install');
      expect(r.error.message).toContain('缺少要安装的条目名称');
    }
    expect(install).not.toHaveBeenCalled();
  });

  it('域层抛异常 → 收敛 ok:false（market/network），进度槽同步落 failed', async () => {
    const install = vi.fn(async () => {
      throw new Error('boom');
    });
    const handler = createMarketHandler({ install, dshHome: DSH_HOME });
    const r = await handler('install', { name: '质检技能' });
    expect(r.ok).toBe(false);
    expect(r.error.code).toBe('market/network');
    const slot = await handler('installProgress', {});
    expect(slot.value.phase).toBe('failed');
    expect(slot.value.result).toEqual(r);
  });
});

describe('installProgress 分发器', () => {
  it('三态流转：idle → running（received 单调、total 有无两分支）→ done（result 缓存）', async () => {
    let notify;
    let finish;
    const install = vi.fn(
      (opts) =>
        new Promise((resolve) => {
          notify = opts.onProgress;
          finish = resolve;
        }),
    );
    const handler = createMarketHandler({ install, dshHome: DSH_HOME });

    // 初始态：无安装记录
    expect(await handler('installProgress', {})).toEqual({
      ok: true,
      value: { phase: 'idle' },
    });

    // 发起安装（不 await）：槽即转 running（方法体同步执行至首个 await；尚不知条目相位，
    // 无 stage——读侧缺省语义 = download）
    const pending = handler('install', { name: '质检技能' });
    expect(await handler('installProgress', {})).toEqual({
      ok: true,
      value: { phase: 'running' },
    });

    // 有 total 回调：running + download 相位 + 字节比例
    notify({ received: 3, total: 9 });
    expect(await handler('installProgress', {})).toEqual({
      ok: true,
      value: { phase: 'running', stage: 'download', received: 3, total: 9 },
    });

    // 无 total 回调（不定式）：整对象替换，无残留 total
    notify({ received: 6 });
    expect(await handler('installProgress', {})).toEqual({
      ok: true,
      value: { phase: 'running', stage: 'download', received: 6 },
    });

    // 终态：done + install 返回值缓存（轮询方竞态下收敛）
    finish({
      ok: true,
      value: { type: 'skill', name: '质检技能', version: '1', result: 'installed' },
    });
    const r = await pending;
    expect(r.ok).toBe(true);
    expect(r.value.result).toBe('installed');
    expect(await handler('installProgress', {})).toEqual({
      ok: true,
      value: { phase: 'done', result: r },
    });
  });

  it('CLI 相位流转：download 字节 → install 相位翻转（字节字段不残留）→ line 末行更新 → 终态', async () => {
    let notify;
    let finish;
    const install = vi.fn(
      (opts) =>
        new Promise((resolve) => {
          notify = opts.onProgress;
          finish = resolve;
        }),
    );
    const handler = createMarketHandler({ install, dshHome: DSH_HOME });

    const pending = handler('install', { name: 'p-plugin', type: 'plugin' });
    // 下载相位字节事实
    notify({ received: 3, total: 9 });
    expect(await handler('installProgress', {})).toEqual({
      ok: true,
      value: { phase: 'running', stage: 'download', received: 3, total: 9 },
    });
    // CLI 启动事件：相位翻转，received/total 不残留（整对象替换）
    notify({ phase: 'install' });
    expect(await handler('installProgress', {})).toEqual({
      ok: true,
      value: { phase: 'running', stage: 'install' },
    });
    // 行事件：line 末行更新（上一行整对象替换不残留）
    notify({ phase: 'install', line: 'Packages: +30' });
    expect(await handler('installProgress', {})).toEqual({
      ok: true,
      value: { phase: 'running', stage: 'install', line: 'Packages: +30' },
    });
    notify({ phase: 'install', line: 'Progress: resolved 30, done' });
    expect(await handler('installProgress', {})).toEqual({
      ok: true,
      value: { phase: 'running', stage: 'install', line: 'Progress: resolved 30, done' },
    });
    // 终态：done + install 返回值缓存
    finish({
      ok: true,
      value: { type: 'plugin', name: 'p-plugin', version: '1', result: 'installed' },
    });
    const r = await pending;
    expect(r.ok).toBe(true);
    expect(await handler('installProgress', {})).toEqual({
      ok: true,
      value: { phase: 'done', result: r },
    });
  });

  it('done 槽持有至下一次 install 启动（无清理面，自然过期）', async () => {
    let finish;
    const install = vi.fn(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const handler = createMarketHandler({ install, dshHome: DSH_HOME });

    const first = handler('install', { name: 'a-skill' });
    finish({
      ok: true,
      value: { type: 'skill', name: 'a-skill', version: '1', result: 'installed' },
    });
    await first;
    const done = await handler('installProgress', {});
    expect(done.value.phase).toBe('done');

    // 第二次 install 启动即重置为 running（上一终态自然过期）
    const pending = handler('install', { name: 'a-skill' });
    const running = await handler('installProgress', {});
    expect(running.value).toEqual({ phase: 'running' });
    finish({ ok: false, message: '企业服务不可达，请稍后重试或联系管理员' });
    const failed = await pending;
    expect(failed.ok).toBe(false);
    const slot = await handler('installProgress', {});
    expect(slot.value.phase).toBe('failed');
    expect(slot.value.result).toEqual(failed);
  });
});

describe('错误 envelope 通道契约（error.details 恒为记录）', () => {
  // 宿主连接层（dsh-client-connection parseConnectionResponse）对 ok:false envelope 强制
  // 校验 details 为记录形态，缺失即整包拒收——通道抛错、面板退化为 catch 泛化文案而非
  // 域层 message（真机实证钉死）。本组为全错误出口的契约扫描断言。
  it('全部 ok:false 出口携带 details 空记录（六分支：browse/detail/install 域层失败、参数失败、意外异常、未知方法）', async () => {
    const fail = { ok: false, message: '企业服务不可达，请稍后重试或联系管理员' };
    const boom = async () => {
      throw new Error('boom');
    };
    const cases = [
      createMarketHandler({ browse: async () => fail, dshHome: DSH_HOME })('browse', {}),
      createMarketHandler({ detail: async () => fail, dshHome: DSH_HOME })('detail', { id: 'x' }),
      createMarketHandler({ install: async () => fail, dshHome: DSH_HOME })('install', {
        name: 'x',
      }),
      createMarketHandler({ install: vi.fn(), dshHome: DSH_HOME })('install', { name: '   ' }),
      createMarketHandler({ install: boom, dshHome: DSH_HOME })('install', { name: 'x' }),
      createMarketHandler({ browse: boom, dshHome: DSH_HOME })('browse', {}),
      createMarketHandler({ browse: vi.fn(), dshHome: DSH_HOME })('nope', {}),
    ];
    const results = await Promise.all(cases);
    for (const r of results) {
      expect(r.ok).toBe(false);
      expect(typeof r.error.code).toBe('string');
      expect(typeof r.error.message).toBe('string');
      expect(r.error.details).toEqual({});
    }
  });
});

// ---- 通道网关（Connection Fetch 路由形态）----

const GATEWAY_URL = 'http://dsh.internal/api/market-panel';

const envelopeRequest = (payload, { method = 'POST', contentType = 'application/json' } = {}) =>
  new Request(GATEWAY_URL, {
    method,
    headers: { 'content-type': contentType },
    body: JSON.stringify(payload),
  });

const envelopeBody = (payload, method, args) => ({
  type: 'client-request',
  rpcId: 'r-1',
  method: 'market-panel',
  payload: { method, args },
  ...payload,
});

describe('通道网关 marketGateway', () => {
  it('合法 client-request → handler 收到 (payload.method, payload.args)，回纯 JSON envelope', async () => {
    const handler = vi.fn(async () => ({
      ok: true,
      value: { entries: [], orphaned: [], note: null },
    }));
    const res = await marketGateway(
      envelopeRequest(envelopeBody(null, 'browse', { keyword: 'x' })),
      handler,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(handler).toHaveBeenCalledWith('browse', { keyword: 'x' }, expect.anything());
    const body = await res.json();
    expect(body).toEqual({
      type: 'server-response',
      rpcId: 'r-1',
      result: { ok: true, value: { entries: [], orphaned: [], note: null } },
    });
  });

  it('ok:false 结果 → envelope 错误透传（面板按 message 呈现错误态）', async () => {
    const handler = vi.fn(async () => ({
      ok: false,
      error: { code: 'market/network', message: '服务不可达', details: {} },
    }));
    const res = await marketGateway(envelopeRequest(envelopeBody(null, 'browse', {})), handler);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result).toEqual({
      ok: false,
      error: { code: 'market/network', message: '服务不可达', details: {} },
    });
  });

  it('envelope 字段缺失/类型不符 → gateway/bad-request envelope（不外抛）', async () => {
    const handler = vi.fn();
    for (const bad of [
      { type: 'other', rpcId: 'r', method: 'market-panel' },
      { type: 'client-request', method: 'market-panel' },
      { type: 'client-request', rpcId: 'r', method: 42 },
      null,
    ]) {
      const res = await marketGateway(envelopeRequest(bad), handler);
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
    expect((await marketGateway(get, handler)).status).toBe(404);
    const wrongPath = new Request('http://dsh.internal/api/market-panel-x', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect((await marketGateway(wrongPath, handler)).status).toBe(404);
    const textType = envelopeRequest({}, { contentType: 'text/plain' });
    expect((await marketGateway(textType, handler)).status).toBe(415);
    const badJson = new Request(GATEWAY_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{oops',
    });
    expect((await marketGateway(badJson, handler)).status).toBe(400);
    expect(handler).not.toHaveBeenCalled();
  });
});
