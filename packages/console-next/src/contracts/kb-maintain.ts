/**
 * @file 知识库维护 API
 * @desc 对齐 server admin-read §3.13、按篇写 §3.10、审核 §3.12
 * @author felix-he
 */
import { api, getToken, UnauthorizedError, ApiError } from '@/api';

export interface KbTreeNode {
  type: 'dir' | 'md';
  name: string;
  path: string;
  title?: string;
  children?: KbTreeNode[];
}

export interface KbAdminDoc {
  vaultId: string;
  path: string;
  title: string;
  frontmatter: string | null;
  content: string;
  sha256: string;
  bytes: number;
}

export interface KbSnapshotMeta {
  id: string;
  reason: string;
  contentSha256: string;
  contentBytes: number;
  createdAt: string;
}

export interface KbBacklink {
  fromPath: string;
  raw: string;
  target: string;
  snippet: string;
}

export interface KbAdminSubmissionRow {
  id: string;
  vaultId: string;
  status: string;
  suggestedTitle: string | null;
  suggestedPath: string | null;
  submitterUsername: string | null;
  sha256: string;
  bytes: number;
  createdAt: string;
}

export interface KbFormalPreview {
  targetPath: string;
  exists: boolean;
  sha256: string | null;
  content: string | null;
}

export interface KbReviewContext {
  submission: KbAdminSubmissionRow & { accountId: string };
  content: string;
  /** 合入路径无法规范化时为 null（与 §3.12 响应一致） */
  formal: KbFormalPreview | null;
}

function vaultBase(vaultId: string): string {
  return `/api/kb/admin/vaults/${encodeURIComponent(vaultId)}`;
}

function wildcardPath(base: string, relPath: string): string {
  const enc = relPath
    .split('/')
    .filter(Boolean)
    .map((s) => encodeURIComponent(s))
    .join('/');
  return `${base}/${enc}`;
}

export function getAdminTree(vaultId: string, signal?: AbortSignal) {
  return api<{ vaultId: string; tree: KbTreeNode[] }>(`${vaultBase(vaultId)}/tree`, { signal });
}

export function getAdminDoc(vaultId: string, path: string, signal?: AbortSignal) {
  return api<KbAdminDoc>(wildcardPath(`${vaultBase(vaultId)}/docs`, path), { signal });
}

export async function putAdminDoc(
  vaultId: string,
  path: string,
  content: string,
  expectSha256?: string | null,
) {
  const url = wildcardPath(`${vaultBase(vaultId)}/docs`, path);
  const token = getToken();
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  if (expectSha256) headers['X-Kb-Content-Sha256'] = expectSha256;
  const res = await fetch(url, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ content }),
  });
  if (res.status === 401) throw new UnauthorizedError();
  const parsed = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = typeof parsed?.error === 'string' ? parsed.error : `请求失败（${res.status}）`;
    throw new ApiError(err, res.status, parsed);
  }
  return parsed as { path: string; sha256: string; created: boolean };
}

export function deleteAdminDoc(vaultId: string, path: string) {
  return api<{ path: string; deleted: boolean }>(wildcardPath(`${vaultBase(vaultId)}/docs`, path), {
    method: 'DELETE',
  });
}

export function listAdminSnapshots(vaultId: string, path: string, signal?: AbortSignal) {
  return api<{ snapshots: KbSnapshotMeta[] }>(`${vaultBase(vaultId)}/snapshots`, {
    query: { path },
    signal,
  });
}

export function restoreAdminSnapshot(vaultId: string, snapshotId: string, path?: string) {
  return api<{ path: string; sha256: string }>(
    `${vaultBase(vaultId)}/snapshots/${encodeURIComponent(snapshotId)}/restore`,
    { method: 'POST', body: path ? { path } : {} },
  );
}

export function listAdminBacklinks(vaultId: string, path: string, signal?: AbortSignal) {
  return api<{ links: KbBacklink[] }>(`${vaultBase(vaultId)}/backlinks`, {
    query: { path },
    signal,
  });
}

export function listAdminSubmissions(
  vaultId: string,
  status: 'pending' | 'approved' | 'rejected' = 'pending',
  signal?: AbortSignal,
) {
  return api<{ submissions: KbAdminSubmissionRow[]; total: number }>(
    `${vaultBase(vaultId)}/submissions`,
    { query: { status, limit: 100, offset: 0 }, signal },
  );
}

export function getAdminSubmission(vaultId: string, id: string, targetPath?: string) {
  return api<KbReviewContext>(`${vaultBase(vaultId)}/submissions/${encodeURIComponent(id)}`, {
    query: targetPath ? { targetPath } : undefined,
  });
}

export function approveAdminSubmission(
  vaultId: string,
  id: string,
  body: { targetPath: string; content: string; formalSha256?: string | null },
) {
  return api(`${vaultBase(vaultId)}/submissions/${encodeURIComponent(id)}/approve`, {
    method: 'POST',
    body,
  });
}

export function rejectAdminSubmission(vaultId: string, id: string) {
  return api(`${vaultBase(vaultId)}/submissions/${encodeURIComponent(id)}/reject`, {
    method: 'POST',
    body: {},
  });
}

export async function putAdminAsset(vaultId: string, path: string, bytes: ArrayBuffer) {
  const url = wildcardPath(`${vaultBase(vaultId)}/assets`, path);
  const token = getToken();
  const headers: Record<string, string> = { 'content-type': 'application/octet-stream' };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(url, { method: 'PUT', headers, body: bytes });
  if (res.status === 401) throw new UnauthorizedError();
  const parsed = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(
      typeof parsed?.error === 'string' ? parsed.error : `请求失败（${res.status}）`,
      res.status,
      parsed,
    );
  }
  return parsed as { path: string; sha256: string; created: boolean };
}

export async function deleteAdminAsset(vaultId: string, path: string) {
  return api<{ path: string; deleted: boolean }>(
    wildcardPath(`${vaultBase(vaultId)}/assets`, path),
    { method: 'DELETE' },
  );
}

export async function getAdminAssetBlob(vaultId: string, path: string, signal?: AbortSignal) {
  const url = wildcardPath(`${vaultBase(vaultId)}/assets`, path);
  const token = getToken();
  const res = await fetch(url, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
    signal,
  });
  if (res.status === 401) throw new UnauthorizedError();
  if (!res.ok) {
    const parsed = await res.json().catch(() => ({}));
    throw new ApiError(
      typeof parsed?.error === 'string' ? parsed.error : `请求失败（${res.status}）`,
      res.status,
      parsed,
    );
  }
  return res.blob();
}
