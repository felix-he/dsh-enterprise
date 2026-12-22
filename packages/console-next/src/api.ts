/**
 * @file 控制台 API 客户端与契约类型
 * @desc api() 为 JSON/multipart 请求；apiBlob() 为鉴权二进制 GET。二者共用 Bearer（localStorage 键
 *   dsh-ent-console-token，无 token 不带头）、401 同步 onUnauthorized 后抛 UnauthorizedError、非 2xx
 *   抛 ApiError（message 优先取响应 JSON 的 error/message）。契约类型与 server 路由逐条对齐。
 * @author TraeCode
 */

/** 401 未授权错误：token 缺失/失效；api() 与 apiBlob() 在 401 时抛出，App 层仍是唯一消费方 */
export class UnauthorizedError extends Error {
  constructor() {
    super('unauthorized');
  }
}

/**
 * 非 2xx 响应错误（含 403）：携带 status、服务端文案与原始 JSON 体（409 的 reason、422 的 violations 等
 * 结构化字段由 lib/action-error 解读），页面按 §9.2 / §8.4 呈现
 */
export class ApiError extends Error {
  readonly status: number;
  /** 响应 JSON 对象；非 JSON 或非对象时为 null */
  readonly body: Record<string, unknown> | null;

  constructor(message: string, status: number, body: Record<string, unknown> | null = null) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

/** GET /api/auth/me 响应（server auth/routes.ts 契约：displayName 可空，role 仅两级） */
export interface AuthUser {
  id: string;
  username: string;
  displayName: string | null;
  role: 'admin' | 'user';
}

const TOKEN_KEY = 'dsh-ent-console-token';

/** 读本地 token（未登录为 null） */
export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

/** 登录成功后写入 token */
export function setToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token);
}

/** 清除本地 token（401 消化与退出共用） */
export function clearToken(): void {
  localStorage.removeItem(TOKEN_KEY);
}

/** 全局 401 处理器集合：api 抛 UnauthorizedError 前同步逐个调用 */
const unauthorizedHandlers = new Set<() => void>();

/**
 * 注册全局 401 处理器：任何请求返回 401 时同步回调（§1.5 唯一消费点在 App 层）
 * @param handler 401 发生时执行的回调（抛 UnauthorizedError 前同步调用）
 * @returns 注销函数：调用后移除该处理器
 */
export function onUnauthorized(handler: () => void): () => void {
  unauthorizedHandlers.add(handler);
  return () => {
    unauthorizedHandlers.delete(handler);
  };
}

/**
 * 拼接查询串：undefined 值跳过，其余经 URLSearchParams 编码
 * @param path 请求路径
 * @param query 查询参数（值允许 undefined 表示缺省）
 * @returns 拼好查询串的完整路径（无有效参数时原样返回）
 */
function buildUrl(
  path: string,
  query: Record<string, string | number | boolean | undefined>,
): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) params.append(key, String(value));
  }
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

/**
 * 统一请求入口：普通对象 body 走 JSON、FormData 原样传（multipart boundary 由浏览器生成）
 * @param path 请求路径（如 /api/auth/me）
 * @param opts 可选项：method、body、query、signal
 * @returns 解析后的响应数据；204 或空响应返回 undefined
 * @throws 401 抛 UnauthorizedError；其余非 2xx 抛 ApiError（message 优先取响应 error/message 字段）
 */
export async function api<T>(
  path: string,
  opts?: {
    method?: string;
    body?: unknown;
    query?: Record<string, string | number | boolean | undefined>;
    signal?: AbortSignal;
  },
): Promise<T> {
  const url = opts?.query ? buildUrl(path, opts.query) : path;

  const headers: Record<string, string> = {};
  const token = getToken();
  if (token) headers.authorization = `Bearer ${token}`;

  let body: BodyInit | undefined;
  if (opts?.body instanceof FormData) {
    body = opts.body;
  } else if (opts?.body !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }

  const res = await fetch(url, {
    method: opts?.method ?? 'GET',
    headers,
    body,
    signal: opts?.signal,
  });

  if (res.status === 401) {
    // 抛出前同步通知已注册处理器，App 层据此清会话切登录（§1.5）
    for (const handler of unauthorizedHandlers) handler();
    throw new UnauthorizedError();
  }

  if (!res.ok) {
    const parsed: unknown = await res.json().catch(() => null);
    const data =
      typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    const detail =
      typeof data?.error === 'string'
        ? data.error
        : typeof data?.message === 'string'
          ? data.message
          : '';
    throw new ApiError(detail || `请求失败（${res.status}）`, res.status, data);
  }

  const text = await res.text();
  return text ? (JSON.parse(text) as T) : (undefined as T);
}

/**
 * 鉴权 GET 二进制响应：401 / 错误 JSON 与 api() 同契约，成功返回 Blob（不做 JSON 解析）
 */
export async function apiBlob(path: string, opts?: { signal?: AbortSignal }): Promise<Blob> {
  const headers: Record<string, string> = {};
  const token = getToken();
  if (token) headers.authorization = `Bearer ${token}`;

  const res = await fetch(path, {
    method: 'GET',
    headers,
    signal: opts?.signal,
  });

  if (res.status === 401) {
    for (const handler of unauthorizedHandlers) handler();
    throw new UnauthorizedError();
  }

  if (!res.ok) {
    const parsed: unknown = await res.json().catch(() => null);
    const data =
      typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    const detail =
      typeof data?.error === 'string'
        ? data.error
        : typeof data?.message === 'string'
          ? data.message
          : '';
    throw new ApiError(detail || `请求失败（${res.status}）`, res.status, data);
  }

  return res.blob();
}
