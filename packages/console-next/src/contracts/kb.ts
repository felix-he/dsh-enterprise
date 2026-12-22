/**
 * @file 知识库管理与访问审计接口契约
 * @desc 与 server kb/admin-routes 对齐。审计为服务端分页（limit 1–200、offset），筛选参数
 *   accountId / vaultId / action / from / to；action=denied 表示当时可读授权不含目标库（实时 grants），
 *   非铸造快照。vault indexedAt 为 null 表示已注册但从未装载。
 * @author TraeCode
 */
import { api } from '@/api';

export interface KbVault {
  vaultId: string;
  displayName: string;
  docCount: number;
  assetCount: number;
  indexedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type KbAuditAction = 'list' | 'read' | 'search' | 'asset' | 'denied';

export interface KbAuditEvent {
  id: string;
  occurredAt: string;
  accountId: string;
  /** 账号已删除时为 null */
  username: string | null;
  kctId: string | null;
  /** 列出可见知识库清单（不针对某个库）时为 null */
  vaultId: string | null;
  action: KbAuditAction;
  targetPath: string | null;
  targetSha256: string | null;
  targetBytes: number | null;
  query: string | null;
  sessionId: string | null;
}

export interface KbAuditQuery {
  accountId?: string;
  vaultId?: string;
  action?: KbAuditAction;
  limit: number;
  offset: number;
}

export function listKbVaults(signal?: AbortSignal) {
  return api<{ vaults: KbVault[] }>('/api/kb/admin/vaults', { signal });
}

export interface KbGrant {
  accountId: string;
  username: string;
  displayName: string | null;
  canWrite: boolean;
  grantedBy: string | null;
  createdAt: string;
}

export interface KbGrantInput {
  accountId: string;
  canWrite: boolean;
}

/** 铸造时点快照，元素为 { vaultId, displayName }；消费时按未知 JSON 归一 */
export interface KbCredential {
  id: string;
  accountId: string;
  username: string | null;
  vaults: unknown;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  status: 'active' | 'expired' | 'revoked';
}

export interface KbCredentialQuery {
  accountId?: string;
  limit: number;
  offset: number;
}

export function uploadKbVault(vaultId: string, displayName: string, file: File) {
  const body = new FormData();
  body.append('vaultId', vaultId);
  body.append('displayName', displayName);
  body.append('package', file);
  return api<KbVault>('/api/kb/admin/vaults/upload', { method: 'POST', body });
}

export function listKbGrants(vaultId: string, signal?: AbortSignal) {
  return api<{ grants: KbGrant[] }>(`/api/kb/admin/vaults/${encodeURIComponent(vaultId)}/grants`, {
    signal,
  });
}

export function replaceKbGrants(vaultId: string, grants: KbGrantInput[]) {
  return api<{ vaultId: string; grants: KbGrantInput[] }>(
    `/api/kb/admin/vaults/${encodeURIComponent(vaultId)}/grants`,
    { method: 'PUT', body: { grants } },
  );
}

export function listKbCredentials(query: KbCredentialQuery, signal?: AbortSignal) {
  return api<{ credentials: KbCredential[]; total: number }>('/api/kb/admin/credentials', {
    query: { ...query },
    signal,
  });
}

export function revokeKbCredential(id: string) {
  return api<{ id: string; revoked: true }>(`/api/kb/admin/credentials/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

/** 快照里的知识库标识；结构异常时返回空数组，不把对象串进表格 */
export function credentialVaultIds(vaults: unknown): string[] {
  if (!Array.isArray(vaults)) return [];
  return vaults.flatMap((item) => {
    if (typeof item === 'string') return [item];
    if (typeof item === 'object' && item !== null && 'vaultId' in item) {
      const vaultId = (item as { vaultId?: unknown }).vaultId;
      return typeof vaultId === 'string' ? [vaultId] : [];
    }
    return [];
  });
}

export function listKbAudit(query: KbAuditQuery, signal?: AbortSignal) {
  return api<{ events: KbAuditEvent[]; total: number }>('/api/kb/admin/audit', {
    query: { ...query },
    signal,
  });
}
