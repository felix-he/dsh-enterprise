/**
 * @file 专家与扩展接口契约
 * @desc 与 server presets / extensions 管理路由逐字段对齐。专家版本 submittedBy 为展示名，
 *   null 表示机器通道上报；扩展版本 submittedBy 为账号对象。技能提交即发布，draft 只出现在插件上。
 * @author TraeCode
 */
import { api, apiBlob } from '@/api';

export interface PresetVersion {
  version: string;
  status: string;
  sha256: string;
  createdAt: string;
  submittedBy: string | null;
}

export interface PresetProfile {
  name: string | null;
  description: string | null;
}

export interface Preset {
  presetId: string;
  displayName: string;
  status: string;
  profile: PresetProfile | null;
  versions: PresetVersion[];
}

export type PresetDeclarationStatus = 'ok' | 'unreadable';

export type PresetToolsManifestStatus = 'present' | 'absent' | 'invalid';

export interface PresetPluginDetail {
  id: string;
  packageName: string;
  origin: 'runtime' | 'bundled';
  role: string | null;
  configSummary: string | null;
}

export interface SkillMarkdownProperty {
  key: string;
  value: string;
}

export interface PresetSkillDetail {
  name: string;
  description: string;
  body: string;
  properties: SkillMarkdownProperty[];
}

export interface PresetToolParameterDetail {
  name: string;
  type: string;
  required: boolean;
  description: string;
}

export interface PresetToolDetail {
  name: string;
  description: string;
  pluginId: string | null;
  parameters: PresetToolParameterDetail[];
}

export interface PresetVersionDetail {
  presetId: string;
  version: string;
  status: string;
  sha256: string;
  size: number;
  bundlePath: string;
  createdAt: string;
  submittedBy: string | null;
  parentVersionId: string | null;
  name: string | null;
  description: string | null;
  persona: string | null;
  declaration: PresetDeclarationStatus;
  plugins: PresetPluginDetail[];
  skills: PresetSkillDetail[];
  tools: PresetToolDetail[];
  toolsManifest: PresetToolsManifestStatus;
}

export type ExtensionVersionStatus = 'draft' | 'published' | 'unpublished';

export interface ExtensionVersion {
  version: string;
  status: ExtensionVersionStatus;
  sha256: string;
  size: number;
  createdAt: string;
  origin: 'original' | 'upstream';
  upstreamRepo: string | null;
  upstreamVersion: string | null;
  license: string | null;
  siblingPackages: string[] | null;
  submittedBy: { id: string; displayName: string } | null;
}

/** 插件版本审核面（admin 单版本 review 端点按需解包） */
export interface CompatibilityCheck {
  anchor: string | null;
  range: string | null;
  parsed: boolean;
  satisfied: boolean | null;
}

export type PluginScanStatus = 'clean' | 'violations' | 'unpack_failed';

export interface RedlineViolationRow {
  path: string;
  rule: string;
}

export type SkillModelInvocation = 'allowed' | 'disabled' | 'undeclared';
export type SkillUserInvocable = 'enabled' | 'disabled' | 'undeclared';

export interface SkillDocumentPayload {
  body: string | null;
  properties: SkillMarkdownProperty[];
  modelInvocation: SkillModelInvocation;
  userInvocable: SkillUserInvocable;
}

export interface ExtensionDetailVersion extends ExtensionVersion {
  downloadUrl: string | null;
  scan?: PluginScanStatus;
  violations?: RedlineViolationRow[];
  dshhub?: Record<string, unknown> | null;
  compatibilityCheck?: CompatibilityCheck;
  skillDocument?: SkillDocumentPayload;
}

export interface ExtensionDetail extends Omit<Extension, 'versions'> {
  versions: ExtensionDetailVersion[];
}

export interface Extension {
  id: string;
  type: 'plugin' | 'skill';
  name: string;
  displayName: string | null;
  description: string;
  createdAt: string;
  updatedAt: string;
  versions: ExtensionVersion[];
}

export function listPresets(signal?: AbortSignal) {
  return api<{ presets: Preset[] }>('/api/presets', { signal });
}

export function getPresetVersionDetail(presetId: string, version: string, signal?: AbortSignal) {
  return api<PresetVersionDetail>(
    `/api/admin/presets/${encodeURIComponent(presetId)}/versions/${encodeURIComponent(version)}`,
    { signal },
  );
}

const PRESET_BUNDLE_DOWNLOAD_ILLEGAL = /[\\/:*?"<>|]/g;

function sanitizePresetBundleDownloadSegment(value: string): string {
  return value.replace(PRESET_BUNDLE_DOWNLOAD_ILLEGAL, '-');
}

/** 保存文件名：{presetId}-{version}.tar；非法文件名字符替为 -，标识与版本去空白后皆空时用 bundle.tar */
export function presetBundleDownloadFileName(presetId: string, version: string): string {
  const id = sanitizePresetBundleDownloadSegment(presetId).trim();
  const ver = sanitizePresetBundleDownloadSegment(version).trim();
  if (!id && !ver) return 'bundle.tar';
  return `${id}-${ver}.tar`;
}

export async function downloadPresetVersionBundle(
  presetId: string,
  version: string,
  signal?: AbortSignal,
): Promise<void> {
  const blob = await apiBlob(
    `/api/presets/${encodeURIComponent(presetId)}/versions/${encodeURIComponent(version)}/download`,
    { signal },
  );
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = presetBundleDownloadFileName(presetId, version);
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
}

export function listAdminExtensions(signal?: AbortSignal) {
  return api<{ extensions: Extension[] }>('/api/extensions/admin', { signal });
}

export interface PublishedPluginAdminSearchHit {
  name: string;
  displayName: string;
  version: string;
}

/** 管理端已发布插件关键字检索（瘦字段，最多 8 条） */
export function searchPublishedPluginsForAdmin(q: string, signal?: AbortSignal) {
  return api<{ extensions: PublishedPluginAdminSearchHit[] }>('/api/extensions/admin', {
    signal,
    query: { type: 'plugin', published: '1', q },
  });
}

export function publishPreset(presetId: string, version: string) {
  return api<{ presetId: string; version: string; status: string }>(
    `/api/presets/${encodeURIComponent(presetId)}/versions/${encodeURIComponent(version)}/publish`,
    { method: 'POST' },
  );
}

export function disablePreset(presetId: string) {
  return api<{ presetId: string; status: string }>(
    `/api/presets/${encodeURIComponent(presetId)}/disable`,
    { method: 'POST' },
  );
}

export function enablePreset(presetId: string) {
  return api<{ presetId: string; status: string }>(
    `/api/presets/${encodeURIComponent(presetId)}/enable`,
    { method: 'POST' },
  );
}

export function deletePreset(presetId: string) {
  return api<{ presetId: string; deleted: true; warning?: string }>(
    `/api/presets/${encodeURIComponent(presetId)}`,
    { method: 'DELETE' },
  );
}

export interface PresetGrants {
  authorId: string | null;
  accountIds: string[];
}

export function getPresetGrants(presetId: string, signal?: AbortSignal) {
  return api<PresetGrants>(`/api/admin/presets/${encodeURIComponent(presetId)}/grants`, { signal });
}

export function putPresetGrants(presetId: string, accountIds: string[]) {
  return api<PresetGrants>(`/api/admin/presets/${encodeURIComponent(presetId)}/grants`, {
    method: 'PUT',
    body: { accountIds },
  });
}

export interface ExtensionPluginReview {
  scan: PluginScanStatus;
  violations: RedlineViolationRow[];
  dshhub: Record<string, unknown> | null;
  compatibilityCheck: CompatibilityCheck;
}

export interface ExtensionSkillReview {
  skillDocument: SkillDocumentPayload;
}

export type ExtensionVersionReview = ExtensionPluginReview | ExtensionSkillReview;

export function getExtension(id: string, signal?: AbortSignal) {
  return api<ExtensionDetail>(`/api/extensions/${encodeURIComponent(id)}`, { signal });
}

export function getExtensionVersionReview(id: string, version: string, signal?: AbortSignal) {
  return api<ExtensionVersionReview>(
    `/api/extensions/${encodeURIComponent(id)}/versions/${encodeURIComponent(version)}/review`,
    { signal },
  );
}

export function publishExtension(id: string, version: string) {
  return api<{ id: string; version: string; status: string }>(
    `/api/extensions/${encodeURIComponent(id)}/versions/${encodeURIComponent(version)}/publish`,
    { method: 'POST' },
  );
}

export function unpublishExtension(id: string, version: string) {
  return api<{ id: string; version: string; status: string }>(
    `/api/extensions/${encodeURIComponent(id)}/versions/${encodeURIComponent(version)}/unpublish`,
    { method: 'POST' },
  );
}

export function deleteExtension(id: string) {
  return api<{ id: string; deleted: true; warning?: string }>(
    `/api/extensions/${encodeURIComponent(id)}`,
    { method: 'DELETE' },
  );
}
