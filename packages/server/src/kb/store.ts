/**
 * @file vault 物理存储层
 * @desc DATA_DIR/vaults/<vaultId> 布局 + 路径安全校验（单点实现）+ MIME 表 + 附件/上传包大小上限。
 * @author felix-he
 */
import { lstatSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { dataDir } from '../presets/bundle-store.js';

// vaultId 业务键约束（对齐 presetId 的长度与字符纪律）
export const VAULT_ID_RE = /^[a-z0-9][a-z0-9-_]{0,63}$/;

/**
 * 路径安全违规（路由层转 400 invalid_path；不泄露 vault 根外文件系统信息）
 */
export class KbPathError extends Error {}

export function vaultRoot(): string {
  return join(dataDir(), 'vaults');
}

export function vaultDir(vaultId: string): string {
  if (!VAULT_ID_RE.test(vaultId)) throw new KbPathError(`invalid vaultId: ${vaultId}`);
  return join(vaultRoot(), vaultId);
}

/**
 * vault 内相对路径 → 绝对路径（全流程安全校验，单点实现）：
 * 1) vaultId 过 VAULT_ID_RE（vaultDir 内抛 KbPathError）；
 * 2) relPath 非空、长度 ≤512、不含 NUL（\0）、不含反斜杠、不以 '/' 开头（拒绝绝对路径）；
 *    URL 编码变体（%2e%2e 等）在解码后统一落入本规则；
 * 3) 按 '/' 切段后不得出现 ''、'.'、'..'（拒绝穿越、空段与规整段）；
 * 4) join + resolve 后必须落在 vault 根前缀内（纵深防御，段已规整则恒成立）；
 * 5) lstat 检查：存在且为符号链接 → 拒绝；不存在 → 放行（由调用方按 404 处理）
 * @param vaultId vault 业务键
 * @param relPath vault 内相对路径
 * @returns 绝对路径
 * @throws KbPathError 非法 / 穿越出根 / 符号链接
 */
export function resolveVaultPath(vaultId: string, relPath: string): string {
  const root = resolve(vaultDir(vaultId));
  if (
    relPath.length === 0 ||
    relPath.length > 512 ||
    relPath.includes('\0') ||
    relPath.includes('\\') ||
    relPath.startsWith('/')
  ) {
    throw new KbPathError(`invalid vault path: ${relPath}`);
  }
  const segments = relPath.split('/');
  for (const seg of segments) {
    if (seg === '' || seg === '.' || seg === '..') {
      throw new KbPathError(`invalid vault path: ${relPath}`);
    }
  }
  const abs = resolve(join(root, ...segments));
  if (!abs.startsWith(root + sep)) {
    throw new KbPathError(`path escapes vault root: ${relPath}`);
  }
  try {
    const st = lstatSync(abs);
    if (st.isSymbolicLink()) throw new KbPathError(`symlink is not allowed: ${relPath}`);
  } catch (err) {
    if (err instanceof KbPathError) throw err;
    // 不存在（ENOENT）→ 放行交由调用方 404；其余错误如实上抛
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  return abs;
}

// 扩展名 MIME 表（附件下发端点）；md/txt 显式 charset=utf-8，保证中文内容客户端不乱码
const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

export function mimeForPath(p: string): string {
  const lower = p.toLowerCase();
  const dot = lower.lastIndexOf('.');
  if (dot === -1) return 'application/octet-stream';
  return MIME_BY_EXT[lower.slice(dot)] ?? 'application/octet-stream';
}

export const DEFAULT_ASSET_MAX_BYTES = 50 * 1024 * 1024;
export const DEFAULT_PACKAGE_MAX_BYTES = 256 * 1024 * 1024;
export const DEFAULT_SUBMISSION_MAX_BYTES = DEFAULT_PACKAGE_MAX_BYTES;

let packageMaxBytesTestOverride: number | undefined;

/** verify 脚本与单测临时收窄包体上限；生产不调用 */
export function setPackageMaxBytesForTests(value: number | undefined): void {
  packageMaxBytesTestOverride = value;
}

/**
 * 附件大小上限（50MB）
 * @param overrideBytes 单测可选覆盖
 * @returns 字节上限
 */
export function assetMaxBytes(overrideBytes?: number): number {
  return overrideBytes ?? DEFAULT_ASSET_MAX_BYTES;
}

/**
 * 上传 zip 包大小上限（256MB；multipart 与解包体检同源）
 * @returns 字节上限
 */
export function packageMaxBytes(): number {
  if (packageMaxBytesTestOverride !== undefined) return packageMaxBytesTestOverride;
  return DEFAULT_PACKAGE_MAX_BYTES;
}

/**
 * 投稿正文字节上限（默认与包上限同级 256MB）
 * @param overrideBytes 单测可选覆盖
 * @returns 字节上限
 */
export function submissionMaxBytes(overrideBytes?: number): number {
  return overrideBytes ?? DEFAULT_SUBMISSION_MAX_BYTES;
}

/**
 * Fastify JSON/raw body 接收上限：与 KB 包上传、附件、投稿 env 上限对齐（取最大）
 * @returns 字节上限
 */
export function httpBodyLimitBytes(): number {
  return Math.max(packageMaxBytes(), assetMaxBytes(), submissionMaxBytes());
}
