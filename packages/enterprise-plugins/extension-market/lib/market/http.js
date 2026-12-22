/**
 * @file 服务端交互
 * @desc 提交链路的传输半：multipart 拼装（零依赖 Buffer 形态，二进制必须 Buffer 拼装）、
 *   HTTP 状态码 → 中文说明映射（不含任何凭据信息）与 postSubmit 上传事务——技能/插件
 *   两分支共用；失败不抛出，返回中文引导。
 * @author felix-he
 */
/* global fetch, Buffer */
import { MAX_EXTENSION_BYTES } from '../extension-pack.js';
import { invalidateSubmitToken } from './env.js';

// ── multipart 拼装（file 字段名固定 bundle）───────────────────────────────
export function buildMultipart(fields, fileName, file) {
  const boundary = `----dsh-market-${Math.random().toString(36).slice(2)}`;
  const parts = [];
  for (const [name, value] of Object.entries(fields)) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
        'utf8',
      ),
    );
  }
  parts.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="bundle"; filename="${fileName}"\r\n` +
        'Content-Type: application/octet-stream\r\n\r\n',
      'utf8',
    ),
    file,
    Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'),
  );
  return { body: Buffer.concat(parts), contentType: `multipart/form-data; boundary=${boundary}` };
}

// ── 状态码 → 中文说明（不含任何凭据信息）──────────────────────────────────
export function httpMessage(status, body) {
  if (status === 401)
    return '提交凭据已过期或未换发，请重跑 dsh-ent start 刷新；仍无效则联系管理员';
  // 插件域高频场景：本机包内容已改但版本号未提升——引导修正动作，不暴露技术细节
  if (status === 409 && body?.error === 'version_conflict') {
    return '该版本号已登记过不同内容：请在 package.json 中提升 version 后重新提交';
  }
  if (status === 413) {
    return `提交内容超过 ${Math.floor(MAX_EXTENSION_BYTES / 1048576)} MiB 上限，请精简后重试`;
  }
  if (status === 400)
    return `请求参数非法：${body?.message ?? body?.error ?? '提交字段校验未通过'}`;
  if (status === 404) return '服务端路由不存在（版本不匹配），请联系管理员核对服务端版本';
  return `提交失败（HTTP ${status}）`;
}

// ── 提交上传事务（POST /api/extensions/submit，两分支共用）──────────────────
// 返回 { ok: false, message } / { ok: false, status, message } / { ok: true, parsed }；
// parsed 为服务端 JSON，成功载荷由各域装配为结果值。
export async function postSubmit({ serverUrl, token, fields, fileName, tarBuffer }) {
  const { body, contentType } = buildMultipart(fields, fileName, tarBuffer);
  let res;
  try {
    res = await fetch(`${serverUrl}/api/extensions/submit`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': contentType },
      body,
    });
  } catch {
    return { ok: false, message: '企业服务不可达，请稍后重试或联系管理员' };
  }
  if (res.status === 401) {
    invalidateSubmitToken(); // 凭据失效：置回未读态，重跑 start 后下次调用自愈
    return { ok: false, status: 401, message: httpMessage(401) };
  }
  let parsed = null;
  try {
    parsed = await res.json();
  } catch {
    // 非 JSON 错误体（如网关裸 502 页）保持 null，按状态码映射
  }
  if (res.status !== 200) {
    return { ok: false, status: res.status, message: httpMessage(res.status, parsed) };
  }
  return { ok: true, parsed };
}
