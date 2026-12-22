/**
 * @file 已发布插件管理端关键字检索
 * @desc 在同一次 admin 列表查询结果上做子串匹配、优先级排序与条数截断；不单独查库。
 * @author felix-he
 */

export interface PluginSearchRow {
  name: string;
  displayName: string;
  version: string;
}

export interface PluginSearchEntry {
  id: string;
  type: string;
  name: string;
  displayName: string | null;
}

export interface PluginSearchVersionRow {
  version: string;
  status: string;
}

/** 版本组内已按 createdAt 降序时，取首个 published 即最新已发布版 */
export function latestPublishedVersion(versions: PluginSearchVersionRow[]): string | null {
  for (const v of versions) {
    if (v.status === 'published') return v.version;
  }
  return null;
}

export function buildPublishedPluginSearchRows(
  entries: PluginSearchEntry[],
  versionsByEntry: Map<string, PluginSearchVersionRow[]>,
): PluginSearchRow[] {
  const rows: PluginSearchRow[] = [];
  for (const entry of entries) {
    if (entry.type !== 'plugin') continue;
    const version = latestPublishedVersion(versionsByEntry.get(entry.id) ?? []);
    if (!version) continue;
    rows.push({ name: entry.name, displayName: entry.displayName ?? '', version });
  }
  return rows;
}

function matchBucket(keyword: string, name: string, displayName: string): number {
  const kw = keyword.toLowerCase();
  const n = name.toLowerCase();
  const d = displayName.toLowerCase();
  if (n === kw) return 0;
  if (n.startsWith(kw)) return 1;
  if (n.includes(kw)) return 2;
  if (d.includes(kw)) return 3;
  return 4;
}

/** 关键字 trim 后对 name、displayName 不区分大小写子串匹配；同级按 name localeCompare；最多 limit 条 */
export function rankAndLimitPluginSearch(
  rows: PluginSearchRow[],
  keyword: string,
  limit = 8,
): PluginSearchRow[] {
  const kw = keyword.trim();
  if (!kw) return [];
  return rows
    .map((row) => ({ row, bucket: matchBucket(kw, row.name, row.displayName) }))
    .filter((x) => x.bucket < 4)
    .sort((a, b) => {
      if (a.bucket !== b.bucket) return a.bucket - b.bucket;
      return a.row.name.localeCompare(b.row.name);
    })
    .slice(0, limit)
    .map((x) => x.row);
}
