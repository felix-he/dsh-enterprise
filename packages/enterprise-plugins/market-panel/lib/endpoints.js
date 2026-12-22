/**
 * @file 插件市场面板端点分发与通道网关
 * @desc 市场面板方法分发（browse / detail / install / installProgress / submit）+ 通道网关。域层消费走
 *   兄弟包门面（extension-market/lib/market.js 的 browseMarket / describeMarketEntry /
 *   installExtension——两包恒同套件物化于 presets/ 同层，相对 import 上跳两级锚定实体树，
 *   源仓与发行物同构；面板零事务逻辑重写——域层与 UI 薄壳分离）。域层失败形态为顶层
 *   { ok: false, message }，通道统一收敛为 { ok: false, error: { code, message, details } }——
 *   error.details 恒为空记录：宿主连接层（dsh-client-connection parseConnectionResponse）
 *   对 ok:false envelope 强制校验 details 为记录形态，缺失即整包拒收（通道抛错），
 *   错误态将退化为客户端 catch 泛化文案而非域层 message——真机实证钉死的通道契约。
 *   install 为请求/响应形态（持有至事务完成；技能事务秒级、插件事务分钟级——通道为进程内
 *   fetch 网关无 OS 超时面），安装进度经 handler 闭包单槽内存态由 installProgress 快照读取
 *   （面板 300ms 轮询，两请求独立；running 槽分相位 stage：download 字节事实 / install
 *   CLI 相位 + line 末行）。市场无二进制端点——网关回包恒为纯 JSON envelope，无 multipart/
 *   attachments 面。依赖可注入（browse / detail / install / dshHome），lib/index.js 仅做
 *   cordis 装配 glue——本模块可独立单测
 * @author felix-he
 */
/* global Response, URL, process */
import {
  browseMarket,
  describeMarketEntry,
  installExtension,
  submitLocalPlugin,
} from '../../extension-market/lib/market.js';
import { resolveArgvMarketProfile } from '../../extension-market/lib/market/profile.js';

/**
 * 创建市场面板 handler（browse / detail / install / installProgress 分发器；依赖可注入，供单测 mock）
 * @param {{browse?: Function, detail?: Function, install?: Function, dshHome?: string}} [overrides] 依赖注入项（缺省用运行时默认）
 * @returns {Function} handle(method, args, signal)——未知 method / 意外异常统一收敛为 ok:false
 */
function createMarketHandler(overrides = {}) {
  const browse = overrides.browse ?? browseMarket;
  const detail = overrides.detail ?? describeMarketEntry;
  const install = overrides.install ?? installExtension;
  const submitLocal = overrides.submit ?? submitLocalPlugin;
  const dshHome = overrides.dshHome ?? process.env.DSH_HOME;

  // 安装会话进度槽（handler 闭包内单槽内存态，整对象替换写——读写原子）：面板安装为原子
  // 交互（安装期按钮锁定，无并发安装面），单槽即契约，不做 jobId 多任务注册表。done/failed
  // 槽持有终态结果（install 方法返回值缓存）至下一次 install 启动——轮询方收敛后自然过期。
  // running 槽带分相位 stage：字节事实事件写 stage 'download'（received/total 比例），
  // CLI 相位事件写 stage 'install'（line 为输出末行，超长截尾归呈现层）；install 启动时
  // 尚不知条目相位，槽为无 stage 的 running（读侧缺省语义 = download）。
  let progress = { phase: 'idle' };

  // 域层分相位事件 → 槽写入（整对象替换：两相位字段互不残留，快照恒为当前相位事实）
  const writeProgress = (p) => {
    if (p.phase === 'install') {
      progress =
        p.line === undefined
          ? { phase: 'running', stage: 'install' }
          : { phase: 'running', stage: 'install', line: p.line };
    } else {
      progress =
        p.total === undefined
          ? { phase: 'running', stage: 'download', received: p.received }
          : { phase: 'running', stage: 'download', received: p.received, total: p.total };
    }
  };

  const methods = {
    // 目录浏览：keyword 可选透传，dshHome / serverUrl 由域层环境解析；失败形态在此收敛
    async browse(args) {
      const r = await browse({
        dshHome,
        keyword: typeof args.keyword === 'string' ? args.keyword : undefined,
        profile: resolveArgvMarketProfile(),
      });
      if (r.ok) {
        return {
          ok: true,
          value: {
            entries: r.value.entries,
            orphaned: r.value.orphaned,
            note: r.value.note ?? null,
          },
        };
      }
      return { ok: false, error: { code: 'market/network', message: r.message, details: {} } };
    },
    // 条目详情：id 透传（版本链权威键），dshHome / serverUrl 由域层环境解析；失败形态在此收敛
    async detail(args) {
      const r = await detail({
        dshHome,
        id: typeof args.id === 'string' ? args.id : undefined,
        profile: resolveArgvMarketProfile(),
      });
      if (r.ok) {
        return { ok: true, value: r.value };
      }
      return { ok: false, error: { code: 'market/network', message: r.message, details: {} } };
    },
    // 统一安装：name 校验后透传域层 installExtension（confirmRequired 碰撞确认协议同源——
    // 域层判定为本机状态唯一权威，先无 confirm 调用、命中本机自建未确认即返回 confirmRequired
    // 形态零下载零改动）。请求持有至事务完成（技能事务秒级、插件事务分钟级——通道为进程内
    // fetch 网关无 OS 超时面）；安装期 onProgress 分相位写进度槽（writeProgress：字节事件
    // download 相位 / CLI 相位事件 install 相位），终态写 done/failed + install 返回值缓存
    // （轮询方收敛）。域层 ok:false 收敛 market/install。
    async install(args) {
      const name = typeof args.name === 'string' ? args.name.trim() : '';
      if (name === '') {
        return {
          ok: false,
          error: {
            code: 'market/install',
            message: '缺少要安装的条目名称，无法安装',
            details: {},
          },
        };
      }
      progress = { phase: 'running' };
      let r;
      try {
        r = await install({
          dshHome,
          name,
          type: args.type,
          confirm: args.confirm,
          profile: resolveArgvMarketProfile(),
          onProgress: writeProgress,
        });
      } catch {
        // 域层意外异常与分发器收敛纪律一致；进度槽同步落 failed（轮询方不悬挂）
        const envelope = {
          ok: false,
          error: { code: 'market/network', message: '市场面板内部错误，请重试', details: {} },
        };
        progress = { phase: 'failed', result: envelope };
        return envelope;
      }
      const envelope = r.ok
        ? { ok: true, value: r.value }
        : { ok: false, error: { code: 'market/install', message: r.message, details: {} } };
      progress = { phase: r.ok ? 'done' : 'failed', result: envelope };
      return envelope;
    },
    // 安装进度快照：读单槽（无参，无副作用）；返回 { phase, stage?, received?, total?, line?, result? }
    installProgress() {
      return { ok: true, value: { ...progress } };
    },
    // 插件收录更新：仅包名 + 缺省 meta（与 plugin_submit 插件分支同一域函数）
    async submit(args) {
      const name = typeof args.name === 'string' ? args.name.trim() : '';
      if (name === '') {
        return {
          ok: false,
          error: {
            code: 'market/submit',
            message: '缺少要提交的插件名称，无法收录',
            details: {},
          },
        };
      }
      const r = await submitLocal(dshHome, name, {}, resolveArgvMarketProfile());
      if (r.ok) {
        return { ok: true, value: r.value };
      }
      return { ok: false, error: { code: 'market/submit', message: r.message, details: {} } };
    },
  };

  // 分发器：未知 method / 意外异常均不外抛，统一收敛为 ok:false——通道不因面板腿崩溃；
  // Object.hasOwn 防原型链名（如 "constructor"）
  async function handle(method, args, signal) {
    if (typeof method !== 'string' || !Object.hasOwn(methods, method)) {
      return {
        ok: false,
        error: {
          code: 'market/unknown-endpoint',
          message: `未知方法：${String(method)}`,
          details: {},
        },
      };
    }
    try {
      return await methods[method](args ?? {}, signal);
    } catch {
      return {
        ok: false,
        error: { code: 'market/network', message: '市场面板内部错误，请重试', details: {} },
      };
    }
  }

  return handle;
}

// ---- 通道网关（Connection Fetch 路由形态，kb-panel 同款）----
// client 半经宿主 connection.rpc.call('/api', 'market-panel', { method, args }) 调入：
// wire 层为 POST /api/market-panel + client-request envelope（宿主 createWebConnectionRpc 协议）；
// 本网关解析 envelope 后按 payload.method 分发，回包按 server-response envelope 构造
// （纯 JSON——市场无二进制端点，无 multipart 面）。

/**
 * Fetch 路由 handler：非法请求回 HTTP 语义响应（404/415/400），合法请求的失败走 ok:false
 * envelope（面板按 error.message 呈现错误态，不整段 HTTP 报错）
 * @param {Request} request 通道请求（POST /api/market-panel + client-request envelope）
 * @param {Function} handler createMarketHandler 产出的分发器
 * @returns {Promise<Response>} server-response envelope（纯 JSON）
 */
async function marketGateway(request, handler) {
  const url = new URL(request.url);
  if (request.method !== 'POST' || url.pathname !== '/api/market-panel') {
    return new Response('not found', { status: 404 });
  }
  if (
    request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !==
    'application/json'
  ) {
    return new Response('content type must be application/json', { status: 415 });
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return new Response('body is not JSON', { status: 400 });
  }
  if (
    !body ||
    body.type !== 'client-request' ||
    typeof body.rpcId !== 'string' ||
    typeof body.method !== 'string'
  ) {
    return Response.json({
      type: 'server-response',
      rpcId: 'invalid-request',
      result: {
        ok: false,
        error: {
          code: 'gateway/bad-request',
          message: 'invalid client-request message',
          details: {},
        },
      },
    });
  }
  const payload = body.payload ?? {};
  const result = await handler(payload.method, payload.args ?? {}, request.signal);
  return Response.json({ type: 'server-response', rpcId: body.rpcId, result });
}

export { createMarketHandler, marketGateway };
