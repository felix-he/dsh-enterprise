/**
 * @file KB 面板 API 请求执行与错误映射
 * @desc RPC 透传语义。统一产出：2xx → { ok: true, response }（由调用方按需取 json / arrayBuffer）；
 *   非 2xx / 网络异常 → { ok: false, error: { code, message } }（已映射，直接透传给 client 半）。
 *   纪律：任何 message 绝不包含 KCT；网络异常只引用 cause.code / err.name 之类简要原因，不引用
 *   原始 err.message（防异常文本携带 URL/query 细节进入错误链）
 * @author felix-he
 */
/* global fetch */

/**
 * 状态码 → 面板错误码全表（透传语义：面板据此分流引导态/禁用态/缺资源态/超限态/审计态）
 * @param {number} status HTTP 状态码
 * @param {object|null} body 服务端 JSON 错误体（可能为 null）
 * @returns {{code: string, message: string}} 面板错误码与中文说明
 */
function mapStatusError(status, body) {
  if (status === 401) {
    // 面板据此显示「重跑 dsh-ent start」引导态（401 明示刷新引导）
    return {
      code: 'kb/auth-expired',
      message: 'KB 凭据已过期或未就绪，请重新运行 dsh-ent start 刷新',
    };
  }
  if (status === 403)
    return { code: 'kb/forbidden', message: '该 vault 未授权（凭据快照内无此知识库）' };
  if (status === 404) return { code: 'kb/not-found', message: '资源不存在或 vault 索引未就绪' };
  if (status === 413) return { code: 'kb/too-large', message: '附件超出大小上限，未下发' };
  if (status === 503) return { code: 'kb/unavailable', message: '审计通道不可用，结果未下发' };
  // 其余状态码（400 invalid_* / 5xx 等）与网络异常同归 kb/network，message 含简要原因
  const detail = body && typeof body.error === 'string' ? `：${body.error}` : '';
  return { code: 'kb/network', message: `KB 请求失败（HTTP ${status}${detail}）` };
}

/**
 * 统一请求出口：Bearer KCT 直调企业 API；fetchImpl 可注入（单测 mock），onUnauthorized 供 401 自愈
 * @param {{url: string, kct: string, signal?: AbortSignal, fetchImpl?: Function, onUnauthorized?: Function}} opts 请求参数（解构注入）
 * @returns {Promise<{ok: true, response: Response} | {ok: false, error: {code: string, message: string}}>} 2xx 给 response，否则给已映射错误
 */
async function kbFetch({ url, kct, signal, fetchImpl = fetch, onUnauthorized }) {
  let res;
  try {
    res = await fetchImpl(url, { headers: { authorization: `Bearer ${kct}` }, signal });
  } catch (err) {
    if (err?.name === 'AbortError')
      return { ok: false, error: { code: 'kb/network', message: '请求已取消' } };
    // 简要原因仅取 cause.code（如 ECONNREFUSED / ENOTFOUND）→ err.name，不含凭据与 URL/query
    const reason = err?.cause?.code ?? err?.name ?? 'network error';
    return { ok: false, error: { code: 'kb/network', message: `企业服务不可达（${reason}）` } };
  }
  if (res.status < 200 || res.status >= 300) {
    // 401 = 凭据失效：置回未读态，用户重跑 dsh-ent start 刷新后无需重启桌面即自愈
    if (res.status === 401) onUnauthorized?.();
    let body = null;
    try {
      body = await res.json();
    } catch {
      // 非 JSON 错误体（如网关裸 502 页）保持 null，仅按状态码映射
    }
    return { ok: false, error: mapStatusError(res.status, body) };
  }
  return { ok: true, response: res };
}

export { kbFetch, mapStatusError };
