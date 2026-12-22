// 插件市场面板 · '/api/market-panel' 通道调用封装：client 半唯一数据出口。
// client 半零凭据、零直连——一切数据经宿主 Connection RPC 到 node 半代理腿（浏览本就匿名）。
// 通道形态（kb-panel 真机实证同款）：宿主 connection.rpc.call('/api', 'market-panel', {method, args})
// → POST /api/market-panel（client-request envelope，宿主 createWebConnectionRpc 协议）→
// node 半 fetch.register 网关（lib/endpoints.js marketGateway）按 method 分发。
// 返回 { ok: true, value } 或 { ok: false, error: { code, message } }。
// 本封装保证永不 reject：通道未就绪 / 调用异常统一收敛为 { ok:false, code:'market/network' }，
// 调用方只需按 ok 分流（面板状态机：错误态 / 正常渲染）。
const CHANNEL = '/api';
const RPC_ENDPOINT = 'market-panel';

let hostCtx = null;

// apply(ctx) 时调用一次，保存宿主上下文供面板组件使用
function initRpc(ctx) {
  hostCtx = ctx;
}

async function marketCall(method, payload, signal) {
  const call = hostCtx?.connection?.rpc?.call;
  if (typeof call !== 'function') {
    return {
      ok: false,
      error: { code: 'market/network', message: '市场通道未就绪（面板数据代理未装载）' },
    };
  }
  try {
    return await call(CHANNEL, RPC_ENDPOINT, { method, args: payload ?? {} }, signal);
  } catch (err) {
    if (err?.name === 'AbortError') {
      return { ok: false, error: { code: 'market/network', message: '请求已取消' } };
    }
    return { ok: false, error: { code: 'market/network', message: '市场通道调用失败' } };
  }
}

export { initRpc, marketCall };
