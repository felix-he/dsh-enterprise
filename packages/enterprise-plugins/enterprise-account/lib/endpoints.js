/**
 * @file 企业账号身份通道端点
 * @desc 只读 $DSH_HOME/enterprise-account.json，经 Connection Fetch 下发 username / displayName
 *   （无令牌字段）。依赖可注入，供单测隔离 dshHome。
 * @author felix-he
 */
/* global Response, URL, process */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const FILE_NAME = 'enterprise-account.json';
const EMPTY = { username: '', displayName: '' };

/**
 * 创建身份读取 handler（method 目前仅支持 get）
 * @param {{dshHome?: string}} [overrides] 可注入 DSH_HOME 根目录
 * @returns {Function} handle(method, args, signal)
 */
function createEnterpriseAccountHandler(overrides = {}) {
  const dshHome = overrides.dshHome ?? process.env.DSH_HOME;

  return async function handle(method) {
    if (method !== 'get') {
      return {
        ok: false,
        error: {
          code: 'enterprise-account/bad-method',
          message: `未知方法：${method}`,
          details: {},
        },
      };
    }
    if (!dshHome) return { ok: true, value: { ...EMPTY } };
    const path = join(dshHome, FILE_NAME);
    if (!existsSync(path)) return { ok: true, value: { ...EMPTY } };
    try {
      const raw = JSON.parse(readFileSync(path, 'utf8'));
      const username = typeof raw.username === 'string' ? raw.username : '';
      const displayName = typeof raw.displayName === 'string' ? raw.displayName : '';
      return { ok: true, value: { username, displayName } };
    } catch {
      return { ok: true, value: { ...EMPTY } };
    }
  };
}

/**
 * Connection Fetch 网关：POST /api/enterprise-account + client-request envelope
 * @param {Request} request 通道 HTTP 请求
 * @param {Function} handler createEnterpriseAccountHandler 产出物
 * @returns {Promise<Response>} server-response envelope 或 HTTP 语义错误
 */
async function enterpriseAccountGateway(request, handler) {
  const url = new URL(request.url);
  if (request.method !== 'POST' || url.pathname !== '/api/enterprise-account') {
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

export { createEnterpriseAccountHandler, enterpriseAccountGateway };
