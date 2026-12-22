/**
 * @file 专家与扩展的列表视图
 * @desc 把目录接口的版本数组收成表格一行：当前已发布版本取创建时间最新的一条 published
 *   （与权益清单「最新 published」同一口径）；待发布草稿取创建时间最新的 draft，且其 createdAt
 *   必须严格晚于当前已发布版本（无已发布版本时仍为最新 draft）。扩展的来源与网络白名单只从接口字段读取。
 * @author TraeCode
 */
import type { Extension, ExtensionVersion, Preset, PresetVersion } from '@/contracts/catalog';

export function latestByCreatedAt<T extends { createdAt: string }>(items: T[]): T | null {
  let best: T | null = null;
  for (const item of items) {
    if (!best || Date.parse(item.createdAt) > Date.parse(best.createdAt)) best = item;
  }
  return best;
}

export type PresetBucket = 'published' | 'draft' | 'disabled';

/** 不进终端权益清单，控制台不提供授权编辑 */
export const ENTERPRISE_PUBLISH_PRESET_ID = 'enterprise-publish';

export function presetGrantsVisible(bucket: PresetBucket, presetId: string): boolean {
  if (presetId === ENTERPRISE_PUBLISH_PRESET_ID) return false;
  return bucket === 'published' || bucket === 'disabled';
}

export function presetGrantEditable(bucket: PresetBucket, presetId: string): boolean {
  return bucket === 'published' && presetId !== ENTERPRISE_PUBLISH_PRESET_ID;
}

export interface PresetRow {
  preset: Preset;
  current: PresetVersion | null;
  draft: PresetVersion | null;
  updatedAt: string | null;
  bucket: PresetBucket;
}

export function presetDetailVersion(row: PresetRow): PresetVersion | null {
  return row.current ?? row.draft ?? latestByCreatedAt(row.preset.versions);
}

export function presetDisplayName(row: PresetRow): string {
  return row.preset.profile?.name ?? row.preset.displayName;
}

/** 待发布草稿：无已发布时取 createdAt 最新的 draft；否则须 createdAt 严格晚于最新 published */
export function presetPendingPublishDraft(versions: PresetVersion[]): PresetVersion | null {
  const current = latestByCreatedAt(versions.filter((version) => version.status === 'published'));
  const latestDraft = latestByCreatedAt(versions.filter((version) => version.status === 'draft'));
  if (!latestDraft) return null;
  if (!current) return latestDraft;
  return Date.parse(latestDraft.createdAt) > Date.parse(current.createdAt) ? latestDraft : null;
}

export function presetRow(preset: Preset): PresetRow {
  const current = latestByCreatedAt(
    preset.versions.filter((version) => version.status === 'published'),
  );
  const draft = presetPendingPublishDraft(preset.versions);
  const updated = latestByCreatedAt(preset.versions);
  let bucket: PresetBucket = 'draft';
  if (preset.status === 'disabled') bucket = 'disabled';
  else if (current) bucket = 'published';
  return { preset, current, draft, updatedAt: updated?.createdAt ?? null, bucket };
}

/** 按最近版本时间倒序；没有版本的专家排在最后 */
export function presetRows(presets: Preset[]): PresetRow[] {
  return presets
    .map(presetRow)
    .sort((a, b) => Date.parse(b.updatedAt ?? '') - Date.parse(a.updatedAt ?? ''));
}

export function extensionHead(extension: Extension): ExtensionVersion | null {
  return latestByCreatedAt(extension.versions);
}

/** 扩展展示名为空时使用稳定的扩展标识 */
export function extensionDisplayName(extension: Pick<Extension, 'displayName' | 'name'>): string {
  return extension.displayName?.trim() || extension.name;
}

export function extensionSource(version: ExtensionVersion | null): string {
  if (!version) return '—';
  if (version.origin === 'original') return '原创';
  const repo = version.upstreamRepo ?? '上游';
  return version.upstreamVersion ? `${repo} · ${version.upstreamVersion}` : repo;
}

function dshhubStringList(
  dshhub: Record<string, unknown> | null | undefined,
  key: string,
): string[] {
  const value = dshhub?.[key];
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && item.length > 0);
}

/** dshhub.capabilities：只收非空字符串项 */
export function dshhubCapabilities(dshhub: Record<string, unknown> | null | undefined): string[] {
  return dshhubStringList(dshhub, 'capabilities');
}

/** dshhub.surfaces：只收非空字符串项 */
export function dshhubSurfaces(dshhub: Record<string, unknown> | null | undefined): string[] {
  return dshhubStringList(dshhub, 'surfaces');
}

/** dshhub.permissions.network：只收下字符串项 */
export function networkHosts(dshhub: Record<string, unknown> | null | undefined): string[] {
  const permissions = dshhub?.permissions;
  if (typeof permissions !== 'object' || permissions === null || Array.isArray(permissions))
    return [];
  const network = (permissions as Record<string, unknown>).network;
  if (!Array.isArray(network)) return [];
  return network.filter((item): item is string => typeof item === 'string' && item.length > 0);
}
