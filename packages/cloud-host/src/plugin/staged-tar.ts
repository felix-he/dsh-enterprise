/**
 * @file 市场插件装前 tar 路径
 * @desc .market-cache 下单一文件名；scoped 包名中的 / 不形成子目录。
 * @author felix-he
 */
import { join } from 'node:path';

export const MARKET_CACHE_DIR = '.market-cache';
export const STAGED_TAR_SUFFIX = '.cli.tar';

const NPM_PACKAGE_NAME_RE = /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;

/** 目录条目名是否允许（含至多一段 scope） */
export function isCatalogPluginEntryName(entryName: string): boolean {
  if (entryName.includes('://') || entryName.includes('\\')) return false;
  const slashes = (entryName.match(/\//g) ?? []).length;
  if (slashes > 1) return false;
  if (slashes === 1 && !entryName.startsWith('@')) return false;
  return NPM_PACKAGE_NAME_RE.test(entryName);
}

/** .market-cache 下单文件基名（不含路径） */
export function marketCacheTarBaseName(entryName: string): string | null {
  if (!isCatalogPluginEntryName(entryName)) return null;
  const safe = entryName.replace(/\//g, '__');
  if (safe.includes('..') || safe === '.' || safe === '') return null;
  return `${safe}${STAGED_TAR_SUFFIX}`;
}

/** 返回 control 落盘的市场插件 tar 在 home 下的宿主路径 */
export function stagedPluginTarHostPath(homeHostPath: string, entryName: string): string | null {
  const base = marketCacheTarBaseName(entryName);
  if (!base) return null;
  return join(homeHostPath, MARKET_CACHE_DIR, base);
}
