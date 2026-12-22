/**
 * @file 装配包详情纯函数
 * @desc 详情页路由、导航匹配外的体积汇总、适配锚文案、裁剪标量展开与清单摘要短显示。
 * @author felix
 */
import type { ArtifactComposition } from '@/contracts/artifacts';

/** 详情页路径；file 空或缺省时不带查询参数 */
export function artifactDetailPath(artifactId: string, version: string, file?: string): string {
  const base = `/artifacts/${encodeURIComponent(artifactId)}/${encodeURIComponent(version)}`;
  const trimmed = file?.trim();
  if (!trimmed) return base;
  return `${base}?file=${encodeURIComponent(trimmed)}`;
}

/** 从详情 URL 的路径段解析登记标识与版本（须已与 encodeURIComponent 对称） */
export function parseArtifactDetailRoute(
  artifactIdEnc: string,
  versionEnc: string,
): {
  artifactId: string;
  version: string;
} {
  return {
    artifactId: decodeURIComponent(artifactIdEnc),
    version: decodeURIComponent(versionEnc),
  };
}

/** 清单摘要展示：前 12 个十六进制字符 */
export function manifestSha256Short(sha256: string): string {
  return sha256.slice(0, 12);
}

type FileLike = { path: string; size: number };

/**
 * 文件归属插件：路径某一段等于插件名，且父目录名为 plugins 或 presets。
 */
export function fileBelongsToPlugin(filePath: string, pluginName: string): boolean {
  const parts = filePath.split('/').filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    if (parts[i] !== pluginName) continue;
    const parent = i > 0 ? parts[i - 1] : '';
    if (parent === 'plugins' || parent === 'presets') return true;
  }
  return false;
}

/**
 * 插件在组成清单中的体积合计；无任何匹配文件时返回 null（界面显示 —），合计为 0 时返回 0。
 */
export function pluginPackedSize(files: FileLike[], pluginName: string): number | null {
  let sum = 0;
  let any = false;
  for (const file of files) {
    if (!fileBelongsToPlugin(file.path, pluginName)) continue;
    any = true;
    sum += file.size;
  }
  return any ? sum : null;
}

/** 组成文件体积之和 */
export function totalCompositionBytes(files: FileLike[]): number {
  return files.reduce((sum, f) => sum + f.size, 0);
}

export type AnchorVerifyState = 'pending' | 'composition-error' | 'ready';

/** 页头第二行：适配锚与登记一致性文案 */
export function formatAnchorVerification(
  registeredDesktop: string | null,
  compositionDesktop: string | null,
  state: AnchorVerifyState,
): string {
  if (state === 'pending') return '—';
  if (state === 'composition-error') return '组成清单没有返回，适配锚未核对';
  if (registeredDesktop === null && compositionDesktop === null) {
    return '登记与组成清单都未记录适配锚';
  }
  if (registeredDesktop === compositionDesktop) return '适配锚与登记一致';
  const reg = registeredDesktop ?? '未记录';
  const comp = compositionDesktop ?? '未记录';
  return `适配锚不一致：登记 ${reg}，组成清单 ${comp}`;
}

export interface TrimScalarRow {
  key: string;
  display: string;
}

/**
 * 裁剪 config：仅平铺标量；对象或数组整值压成一行 JSON。键顺序保持对象字段顺序。
 */
export function expandTrimConfigScalars(config: unknown): TrimScalarRow[] {
  if (config === null || typeof config !== 'object' || Array.isArray(config)) return [];
  const rows: TrimScalarRow[] = [];
  for (const [key, val] of Object.entries(config as Record<string, unknown>)) {
    if (val === null) rows.push({ key, display: '空' });
    else if (typeof val === 'string') rows.push({ key, display: val });
    else if (typeof val === 'number') rows.push({ key, display: String(val) });
    else if (typeof val === 'boolean') rows.push({ key, display: String(val) });
    else rows.push({ key, display: JSON.stringify(val) });
  }
  return rows;
}

/** 选定文件在组成清单中是否存在 */
export function compositionHasFile(
  files: ArtifactComposition['files'],
  path: string | null | undefined,
): boolean {
  const p = path?.trim();
  if (!p) return false;
  return files.some((f) => f.path === p);
}

/** 文件路径的全部祖先目录（不含自身） */
export function fileAncestorDirPaths(filePath: string): string[] {
  const parts = filePath.split('/').filter(Boolean);
  if (parts.length <= 1) return [];
  const out: string[] = [];
  for (let i = 1; i < parts.length; i++) {
    out.push(parts.slice(0, i).join('/'));
  }
  return out;
}
