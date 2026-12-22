/**
 * @file KB 面板端点分发与通道网关
 * @desc 十路 endpoint + 通道网关（阅读七法；我的投稿 submissionStats/List/Detail）。
 *   GET + Bearer KCT，JSON 透传；asset 经 multipart 下发。依赖全部
 *   可注入（config reader / fetch），lib/index.js 仅做 cordis 装配 glue——本模块可独立单测
 * @author felix-he
 */
/* global fetch, URLSearchParams, URL, Response, FormData, Blob */
import { createConfigReader } from './kct.js';
import { kbFetch } from './api.js';

/**
 * 401 与「本地无 KCT（未运行 start / 无授权）」共用引导态：面板对两者显示同一条
 * 「重跑 dsh-ent start」引导（无 KCT 与过期不可区分时文案同时覆盖，入口已由 status 门控）
 */
const AUTH_EXPIRED = {
  code: 'kb/auth-expired',
  message: 'KB 凭据已过期或未就绪，请重新运行 dsh-ent start 刷新',
};

/**
 * 本地参数校验失败（非服务端语义；服务端 AJV 仍最终把关）
 * @param {string} message 面向用户的错误说明
 * @returns {{ ok: false, error: { code: string, message: string } }} kb/bad-request 形态
 */
function badRequest(message) {
  return { ok: false, error: { code: 'kb/bad-request', message } };
}

/**
 * 校验必填非空字符串
 * @param {string} name 参数名（用于错误文案）
 * @param {*} value 待校验值
 * @returns {ReturnType<typeof badRequest>|null} 非法时返回 badRequest，否则 null
 */
function requireString(name, value) {
  return typeof value === 'string' && value.length > 0
    ? null
    : badRequest(`${name} 需为非空字符串`);
}

/**
 * 相对路径逐段编码（镜像 kb-tools kb_read 先例）：提前拒绝空段 / "." / ".."。
 * 这类段不被 encodeURIComponent 转义，fetch 端 URL 规范化会把 ".." 折叠掉，
 * 行为退化为不可预期的 404/403；在此显式拒绝使行为确定。中文段经编码，"/" 分隔符保留
 * @param {string} path vault 内相对路径
 * @returns {string|null} 编码路径；非法段时 null
 */
function encodeRelPath(path) {
  const segments = String(path).split('/');
  if (segments.some((s) => s === '' || s === '.' || s === '..')) return null;
  return segments.map(encodeURIComponent).join('/');
}

/**
 * 2xx JSON 响应 → RPC value（解析失败归 kb/network，不外抛）
 * @param {Response} response 已确认为 2xx 的 fetch 响应
 * @returns {Promise<{ ok: true, value: unknown } | { ok: false, error: object }>} 解析后的 RPC 载荷
 */
async function jsonValue(response) {
  try {
    return { ok: true, value: await response.json() };
  } catch {
    return { ok: false, error: { code: 'kb/network', message: 'KB 响应格式异常（非 JSON）' } };
  }
}

/**
 * 创建 KB 面板 handler（十 endpoint 分发器；依赖可注入，供单测 mock）
 * @param {{config?: object, fetchImpl?: Function}} [overrides] 依赖注入项（缺省用运行时默认）
 * @returns {Function} handle(endpoint, payload, signal)——未知 endpoint / 意外异常统一收敛为 ok:false
 */
function createKbHandler(overrides = {}) {
  const config = overrides.config ?? createConfigReader();
  const fetchImpl = overrides.fetchImpl ?? fetch;

  /**
   * 前置就绪检查 + 统一请求（除 status 外九法共用）：
   * 无 KCT → 引导态；无 serverUrl → 环境态；其余交 kbFetch 按状态码映射
   * @param {string} pathname 以 / 开头的 API 路径
   * @param {AbortSignal} [signal] 取消信号，透传 fetch
   */
  async function call(pathname, signal) {
    const kct = config.readKct();
    if (!kct) return { ok: false, error: AUTH_EXPIRED };
    const serverUrl = config.readServerUrl();
    if (!serverUrl) {
      return {
        ok: false,
        error: {
          code: 'kb/network',
          message: '企业服务地址未配置（config.json 缺 serverUrl），请检查企业壳安装',
        },
      };
    }
    return kbFetch({
      url: `${serverUrl}${pathname}`,
      kct,
      signal,
      fetchImpl,
      onUnauthorized: config.invalidateKct,
    });
  }

  const endpoints = {
    /**
     * 门控探测：仅判 KCT 是否就绪，不发任何网络请求（无 KCT → ready:false，面板隐藏入口）。
     * 凭据文件只存 token、不含过期时刻（KCT 为不透明随机串，服务端仅存哈希）→
     * expiresAt 恒 null（契约预留位，后续如注入过期信息再启用）。status 永不报错。
     */
    async status() {
      return { ok: true, value: { ready: config.readKct() != null, expiresAt: null } };
    },

    async listVaults(_payload, signal) {
      const r = await call('/api/kb/vaults', signal);
      return r.ok ? jsonValue(r.response) : r;
    },

    async tree(payload, signal) {
      const invalid = requireString('vaultId', payload.vaultId);
      if (invalid) return invalid;
      const r = await call(`/api/kb/vaults/${encodeURIComponent(payload.vaultId)}/tree`, signal);
      return r.ok ? jsonValue(r.response) : r;
    },

    async doc(payload, signal) {
      const invalid = requireString('vaultId', payload.vaultId);
      if (invalid) return invalid;
      const invalidPath = requireString('path', payload.path);
      if (invalidPath) return invalidPath;
      const encoded = encodeRelPath(payload.path);
      if (encoded === null) return badRequest('路径非法（不允许空段、"." 或 ".." 段）');
      const r = await call(
        `/api/kb/vaults/${encodeURIComponent(payload.vaultId)}/docs/${encoded}`,
        signal,
      );
      return r.ok ? jsonValue(r.response) : r;
    },

    async search(payload, signal) {
      const invalid = requireString('vaultId', payload.vaultId);
      if (invalid) return invalid;
      const q = typeof payload.q === 'string' ? payload.q.trim() : '';
      if (q.length < 1 || q.length > 256) return badRequest('检索词需为 1-256 字符');
      const limit = payload.limit ?? 10;
      if (!Number.isInteger(limit) || limit < 1 || limit > 50)
        return badRequest('limit 需为 1-50 的整数');
      /** 中文检索词经 URLSearchParams 以 application/x-www-form-urlencoded 百分号编码下发（kb-tools 同款） */
      const query = new URLSearchParams({ q, limit: String(limit) });
      const r = await call(
        `/api/kb/vaults/${encodeURIComponent(payload.vaultId)}/search?${query}`,
        signal,
      );
      return r.ok ? jsonValue(r.response) : r;
    },

    async asset(payload, signal) {
      const invalid = requireString('vaultId', payload.vaultId);
      if (invalid) return invalid;
      const invalidPath = requireString('path', payload.path);
      if (invalidPath) return invalidPath;
      const encoded = encodeRelPath(payload.path);
      if (encoded === null) return badRequest('路径非法（不允许空段、"." 或 ".." 段）');
      const r = await call(
        `/api/kb/vaults/${encodeURIComponent(payload.vaultId)}/assets/${encoded}`,
        signal,
      );
      if (!r.ok) return r;
      let bytes;
      try {
        bytes = new Uint8Array(await r.response.arrayBuffer());
      } catch {
        return { ok: false, error: { code: 'kb/network', message: 'KB 附件读取失败' } };
      }
      /**
       * 字节附件契约（通道 multipart 形态）：value 中附件位放 null 占位，二进制走 attachments
       * 数组（path 定位 value 内字段名，客户端半自动还原为 ArrayBuffer 视图）——二进制不经 JSON
       * base64 编码，保真下发；mime 取响应 Content-Type
       */
      const mime = r.response.headers.get('content-type');
      return { ok: true, value: { mime, bytes: null }, attachments: [{ path: ['bytes'], bytes }] };
    },

    async resolve(payload, signal) {
      const invalid = requireString('vaultId', payload.vaultId);
      if (invalid) return invalid;
      const invalidRef = requireString('ref', payload.ref);
      if (invalidRef) return invalidRef;
      const query = new URLSearchParams({ ref: payload.ref });
      const r = await call(
        `/api/kb/vaults/${encodeURIComponent(payload.vaultId)}/resolve?${query}`,
        signal,
      );
      return r.ok ? jsonValue(r.response) : r;
    },

    async submissionStats(_payload, signal) {
      const r = await call('/api/kb/submissions/stats', signal);
      return r.ok ? jsonValue(r.response) : r;
    },

    async submissionList(payload, signal) {
      const limit = payload.limit ?? 50;
      const offset = payload.offset ?? 0;
      if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
        return badRequest('limit 需为 1-200 的整数');
      }
      if (!Number.isInteger(offset) || offset < 0) {
        return badRequest('offset 需为非负整数');
      }
      const query = new URLSearchParams({ limit: String(limit), offset: String(offset) });
      if (typeof payload.vaultId === 'string' && payload.vaultId.length > 0) {
        query.set('vaultId', payload.vaultId);
      }
      const r = await call(`/api/kb/submissions?${query}`, signal);
      return r.ok ? jsonValue(r.response) : r;
    },

    async submissionDetail(payload, signal) {
      const invalid = requireString('id', payload.id);
      if (invalid) return invalid;
      const r = await call(`/api/kb/submissions/${encodeURIComponent(payload.id)}`, signal);
      return r.ok ? jsonValue(r.response) : r;
    },
  };

  /**
   * 分发器（即通道 handler 主体）：未知 endpoint / 意外异常均不外抛，
   * 统一收敛为 ok:false——通道不因面板腿崩溃；Object.hasOwn 防原型链名（如 "constructor"）
   * @param {string} endpoint RPC 方法名
   * @param {object} payload 方法入参
   * @param {AbortSignal} [signal] 取消信号
   */
  async function handle(endpoint, payload, signal) {
    if (typeof endpoint !== 'string' || !Object.hasOwn(endpoints, endpoint)) {
      return {
        ok: false,
        error: { code: 'kb/unknown-endpoint', message: `未知方法：${String(endpoint)}` },
      };
    }
    try {
      return await endpoints[endpoint](payload ?? {}, signal);
    } catch {
      return { ok: false, error: { code: 'kb/network', message: 'KB 面板内部错误，请重试' } };
    }
  }

  return handle;
}

/**
 * 通道网关（Connection Fetch 路由形态，真机实证）。
 * client 半经宿主 connection.rpc.call('/api', 'kb-panel', { method, args }) 调入：
 * wire 层为 POST /api/kb-panel + client-request envelope（宿主 createWebConnectionRpc 协议）；
 * 本网关解析 envelope 后按 payload.method 分发到十路 handler，回包按 server-response
 * envelope 构造（形态镜像 dsh-client-connection fullResponse/rpcFetchHandler——含 asset 的
 * multipart 字节附件，client 半 parseBinaryResponse 自动还原）。
 */

/**
 * server-response envelope 构造：错误与纯 JSON 走 Response.json；带字节附件走 multipart
 * FormData（metadata part + bytes-N part，path 定位 value 内字段占位）——二进制不经 JSON base64
 * @param {string} rpcId 与 client-request 对应的请求 id
 * @param {object} result handler 返回值（可含 attachments）
 * @returns {Response} server-response JSON 或 multipart
 */
function envelopeResponse(rpcId, result) {
  if (!result.ok) return Response.json({ type: 'server-response', rpcId, result });
  const { attachments, ...success } = result;
  const body = { type: 'server-response', rpcId, result: success };
  if (!attachments || attachments.length === 0) return Response.json(body);
  const parts = new FormData();
  const meta = attachments.map((a, i) => {
    const part = `bytes-${i}`;
    parts.set(part, new Blob([new Uint8Array(a.bytes)]));
    return { path: [...a.path], codec: 'bytes', part };
  });
  parts.set('metadata', JSON.stringify({ ...body, attachments: meta }));
  return new Response(parts);
}

/**
 * Fetch 路由 handler：非法请求回 HTTP 语义响应（405/415/400/404），合法请求的失败走 ok:false
 * envelope（面板按 error.code 分流，不整段 HTTP 报错）
 * @param {Request} request 通道请求（POST /api/kb-panel + client-request envelope）
 * @param {Function} handler createKbHandler 产出的分发器
 * @returns {Promise<Response>} server-response envelope（纯 JSON 或含字节附件的 multipart）
 */
async function kbGateway(request, handler) {
  const url = new URL(request.url);
  if (request.method !== 'POST' || url.pathname !== '/api/kb-panel') {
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
  return envelopeResponse(body.rpcId, result);
}

export { createKbHandler, kbGateway };
