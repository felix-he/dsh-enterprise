/**
 * @file 会话与登录态
 * @desc 模块级缓存 GET /api/auth/me 会话（ensureSession）：无 token 不发请求直接匿名；
 *   401（UnauthorizedError）消化为匿名并顺手清 token；非 401 失败不缓存、允许重试。
 *   useAuth 以 React state 订阅该缓存消费，页面组件 mount 不重打接口；logout 清 token 并将
 *   会话重置为匿名（支持重新 ensureSession）。登录接口成功后即可写入 token，但 status 仍保持匿名，
 *   直到 signIn 重新确立会话（成功过渡期间登录页不被卸掉）。role 仅供「账号与权限」页展示当前账号
 *   （§9.1），不得据此写任何渲染分支。
 * @author TraeCode
 */
import { useSyncExternalStore } from 'react';

import { UnauthorizedError, api, clearToken, getToken, setToken, type AuthUser } from '@/api';

/** 会话快照：status 三态；user/role 仅 authed 时非空 */
export interface AuthState {
  status: 'checking' | 'authed' | 'anonymous';
  user: AuthUser | null;
  role: 'admin' | 'user' | null;
}

const ANONYMOUS: AuthState = { status: 'anonymous', user: null, role: null };

let state: AuthState = { status: 'checking', user: null, role: null };
const listeners = new Set<() => void>();

function setSession(next: AuthState): void {
  state = next;
  for (const listener of listeners) listener();
}

let inflight: Promise<void> | null = null;

async function resolveSession(): Promise<void> {
  if (!getToken()) {
    setSession(ANONYMOUS);
    return;
  }
  try {
    const user = await api<AuthUser>('/api/auth/me');
    setSession({ status: 'authed', user, role: user.role });
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      clearToken(); // token 已失效：顺手清掉
      setSession(ANONYMOUS);
      return;
    }
    throw err;
  }
}

/**
 * 确立会话（模块级缓存，幂等）：校验本地 token 对应的会话并写入订阅源
 * @returns 会话确立结果：无 token 或 401 消化为匿名；非 401 异常向上抛且不缓存（可重试）
 */
export function ensureSession(): Promise<void> {
  if (inflight) return inflight;
  inflight = resolveSession().catch((err: unknown) => {
    inflight = null;
    throw err;
  });
  return inflight;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // 订阅即确保会话确立：多组件共享同一 promise，mount 不重打接口
  void ensureSession().catch(() => {
    // 网络/服务端异常：保留 token 回匿名，刷新或重新登录后可重试
    setSession(ANONYMOUS);
  });
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): AuthState {
  return state;
}

/**
 * 会话 hook：订阅模块级会话缓存（不发起重复请求）
 * @returns 当前会话快照（status/user/role；role 仅展示用，不得写渲染分支）
 */
export function useAuth(): AuthState {
  return useSyncExternalStore(subscribe, getSnapshot);
}

/**
 * 退出登录：清 token、丢弃会话缓存并广播匿名（此后 ensureSession 可重新确立会话）
 */
export function logout(): void {
  clearToken();
  inflight = null;
  setSession(ANONYMOUS);
}

/**
 * 登录成功后进入会话：写入 token 并重新拉取 /api/auth/me。
 * 登录接口本身的 401 是凭据错误，由登录页消化，不经过本函数。
 * @param token 登录接口返回的会话 token
 * @throws 无 token、或 /me 未能进入 authed（401 已由 api 清会话）时抛 UnauthorizedError；网络错误原样上抛
 */
export async function signIn(token: string): Promise<void> {
  if (!token) throw new UnauthorizedError();
  setToken(token);
  inflight = null;
  await ensureSession();
  if (state.status !== 'authed') throw new UnauthorizedError();
}
