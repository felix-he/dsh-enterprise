/**
 * @file 账号接口契约
 * @desc 与 server auth/routes.ts 对齐：GET /api/admin/accounts 全量返回、按创建时间倒序；
 *   POST /api/admin/accounts/:id/reset-password 设新密码（8–128 位）并撤销该账号全部会话，账号不存在 404。
 * @author TraeCode
 */
import { api } from '@/api';

export interface Account {
  id: string;
  username: string;
  displayName: string | null;
  role: 'admin' | 'user';
  disabled: boolean;
  createdAt: string;
}

export function listAccounts(signal?: AbortSignal) {
  return api<{ accounts: Account[] }>('/api/admin/accounts', { signal });
}

export function resetAccountPassword(id: string, password: string) {
  return api<{ id: string; ok: true }>(
    `/api/admin/accounts/${encodeURIComponent(id)}/reset-password`,
    { method: 'POST', body: { password } },
  );
}

export function createAccount(input: {
  username: string;
  password: string;
  displayName: string;
  role: Account['role'];
}) {
  return api<{ id: string; username: string; role: Account['role'] }>('/api/admin/accounts', {
    method: 'POST',
    body: input,
  });
}

export function disableAccount(id: string) {
  return api<{ id: string; disabled: true }>(
    `/api/admin/accounts/${encodeURIComponent(id)}/disable`,
    { method: 'POST' },
  );
}

export function enableAccount(id: string) {
  return api<{ id: string; disabled: false }>(
    `/api/admin/accounts/${encodeURIComponent(id)}/enable`,
    { method: 'POST' },
  );
}

export interface SubmitCredential {
  id: string;
  accountId: string;
  username: string | null;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  status: 'active' | 'expired' | 'revoked';
}

export function listSubmitGrants(signal?: AbortSignal) {
  return api<{ usernames: string[] }>('/api/presets/submit-grants', { signal });
}

export function replaceSubmitGrants(usernames: string[]) {
  return api<{ ok: true; usernames: string[] }>('/api/presets/submit-grants', {
    method: 'PUT',
    body: { usernames },
  });
}

export function listSubmitCredentials(signal?: AbortSignal) {
  return api<{ credentials: SubmitCredential[] }>('/api/presets/submit-credentials/admin', {
    signal,
  });
}

export function revokeSubmitCredential(id: string) {
  return api<{ id: string; revoked: true }>(
    `/api/presets/submit-credentials/${encodeURIComponent(id)}`,
    { method: 'DELETE' },
  );
}

/** 为当前登录账号铸造提交凭据；明文 token 仅此次返回 */
export function mintSubmitCredential() {
  return api<{ token: string; expiresAt: string }>('/api/presets/submit-credentials', {
    method: 'POST',
  });
}
