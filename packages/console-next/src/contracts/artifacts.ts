/**
 * @file 装配包接口契约
 * @desc 与 server artifacts 路由逐字段对齐：列表按 createdAt 倒序；组成与文件预览按版本取；
 *   撤回幂等（已撤回再撤回返回 idempotent=true），版本不存在 404。
 *   硬删仅对已撤回：DELETE admin，已登记 409。
 *   管理员上传登记只提交 bundle（tar），标识、版本和桌面版本锚以包内清单为准。
 * @author TraeCode
 */
import { api } from '@/api';

export type ArtifactStatus = 'registered' | 'withdrawn';

export interface Artifact {
  artifactId: string;
  version: string;
  manifestSha256: string;
  status: ArtifactStatus;
  createdAt: string;
  /** 适配锚：build-manifest 记录的桌面版本；清单不可读或未记录为 null */
  desktopVersion: string | null;
}

export interface ArtifactComposition {
  plugins: { name: string; version: string }[];
  trims: { id: string; action: 'disable' | 'config'; config?: unknown }[];
  desktopVersion: string | null;
  files: { path: string; sha256: string; size: number }[];
}

export interface ArtifactFilePreview {
  path: string;
  size: number;
  sha256: string;
  /** 仅文本白名单且 ≤ 256 KiB 时返回 */
  content?: string;
}

function versionPath(artifactId: string, version: string): string {
  return `/api/artifacts/${encodeURIComponent(artifactId)}/${encodeURIComponent(version)}`;
}

export function listArtifacts(signal?: AbortSignal) {
  return api<{ artifacts: Artifact[] }>('/api/artifacts', { signal });
}

export function getArtifactComposition(artifactId: string, version: string, signal?: AbortSignal) {
  return api<ArtifactComposition>(`${versionPath(artifactId, version)}/composition`, { signal });
}

export function previewArtifactFile(
  artifactId: string,
  version: string,
  path: string,
  signal?: AbortSignal,
) {
  return api<ArtifactFilePreview>(`${versionPath(artifactId, version)}/preview`, {
    query: { path },
    signal,
  });
}

export function withdrawArtifact(artifactId: string, version: string) {
  return api<{ artifactId: string; version: string; status: 'withdrawn'; idempotent?: boolean }>(
    `${versionPath(artifactId, version)}/withdraw`,
    { method: 'POST' },
  );
}

export function deleteArtifact(artifactId: string, version: string) {
  const base = `/api/admin/artifacts/${encodeURIComponent(artifactId)}/${encodeURIComponent(version)}`;
  return api<{ artifactId: string; version: string; deleted: true; warning?: string }>(base, {
    method: 'DELETE',
  });
}

/** 上传预览：标识、版本、桌面版本锚，均来自包内清单 */
export interface ArtifactUploadPreview {
  artifactId: string;
  version: string;
  desktopVersion: string;
}

export interface ArtifactUploadResult extends ArtifactUploadPreview {
  manifestSha256: string;
  idempotent?: boolean;
}

function bundleForm(file: File): FormData {
  const body = new FormData();
  body.append('bundle', file);
  return body;
}

/** 读取 tar 清单并校验桌面版本锚，不登记 */
export function previewArtifactUpload(file: File) {
  return api<ArtifactUploadPreview>('/api/admin/artifacts/preview', {
    method: 'POST',
    body: bundleForm(file),
  });
}

export interface ArtifactGeneratePreview {
  desktopVersion: string;
  anchorSource: 'current' | 'highest-packaged';
}

export interface ArtifactGenerateResult {
  artifactId: string;
  version: string;
  desktopVersion: string;
  manifestSha256: string;
  idempotent?: boolean;
}

export function getArtifactGeneratePreview(signal?: AbortSignal) {
  return api<ArtifactGeneratePreview>('/api/admin/artifacts/generate-preview', { signal });
}

export function generateArtifactOnServer() {
  return api<ArtifactGenerateResult>('/api/admin/artifacts/generate', { method: 'POST' });
}

/** 上传 tar 并登记。同版本同内容幂等放行 */
export function registerArtifactUpload(file: File) {
  return api<ArtifactUploadResult>('/api/admin/artifacts', {
    method: 'POST',
    body: bundleForm(file),
  });
}
