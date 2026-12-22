// KB 面板 · '/api/kb-panel' 通道调用封装：client 半唯一数据出口。
// client 半零凭据——一切数据经宿主 Connection RPC 到 node 半代理腿，凭据不进浏览器上下文。
// 通道形态（真机实证）：宿主 connection.rpc.call('/api', 'kb-panel', {method, args})
// → POST /api/kb-panel（client-request envelope，宿主 createWebConnectionRpc 协议）→
// node 半 fetch.register 网关（lib/endpoints.js kbGateway）按 method 分发七方法。
// 返回 { ok: true, value } 或 { ok: false, error: { code, message } }
//   （code ∈ kb/auth-expired | kb/forbidden | kb/not-found | kb/too-large | kb/unavailable | kb/network）
// 本封装保证永不 reject：通道未就绪 / 调用异常统一收敛为 { ok:false, code:'kb/network' }，
// 调用方只需按 ok 与 error.code 分流（面板状态机：错误态 / 401 引导态 / 正常渲染）。
const CHANNEL = '/api';
const RPC_ENDPOINT = 'kb-panel';

let hostCtx = null;

// apply(ctx) 时调用一次，保存宿主上下文供面板组件使用
function initRpc(ctx) {
  hostCtx = ctx;
}

async function kbCall(endpoint, payload, signal) {
  const call = hostCtx?.connection?.rpc?.call;
  if (typeof call !== 'function') {
    return { ok: false, error: { code: 'kb/network', message: 'KB 通道未就绪（面板数据代理未装载）' } };
  }
  try {
    return await call(CHANNEL, RPC_ENDPOINT, { method: endpoint, args: payload ?? {} }, signal);
  } catch (err) {
    if (err?.name === 'AbortError') {
      return { ok: false, error: { code: 'kb/network', message: '请求已取消' } };
    }
    return { ok: false, error: { code: 'kb/network', message: 'KB 通道调用失败' } };
  }
}

export { kbCall, initRpc };
