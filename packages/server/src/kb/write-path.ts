/**
 * @file 按篇写路径纪律
 * @desc 与 loader/scanner 排除规则一致；在 resolveVaultPath 之前校验业务路径。
 * @author felix-he
 */
import { EXCLUDED_DIRS, EXCLUDED_FILES } from './loader.js';
import { KbPathError } from './store.js';

/**
 * 治理端写入目标路径是否允许
 * @param relPath vault 内相对路径
 * @param kind doc 必须 .md；asset 为非 .md 文件
 * @throws KbPathError
 */
export function assertWritableRelPath(relPath: string, kind: 'doc' | 'asset'): void {
  if (
    relPath.length === 0 ||
    relPath.length > 512 ||
    relPath.includes('\0') ||
    relPath.includes('\\') ||
    relPath.startsWith('/')
  ) {
    throw new KbPathError(`invalid vault path: ${relPath}`);
  }
  const lower = relPath.toLowerCase();
  if (kind === 'doc' && !lower.endsWith('.md')) {
    throw new KbPathError(`not a document path: ${relPath}`);
  }
  if (kind === 'asset' && lower.endsWith('.md')) {
    throw new KbPathError(`use docs endpoint for markdown: ${relPath}`);
  }
  const segments = relPath.split('/');
  for (const seg of segments) {
    if (seg === '' || seg === '.' || seg === '..') {
      throw new KbPathError(`invalid vault path: ${relPath}`);
    }
    if (seg.startsWith('.')) {
      throw new KbPathError(`hidden path segment: ${relPath}`);
    }
    if (EXCLUDED_DIRS.includes(seg)) {
      throw new KbPathError(`excluded path segment: ${relPath}`);
    }
  }
  const base = segments[segments.length - 1]!;
  if (EXCLUDED_FILES.includes(base)) {
    throw new KbPathError(`excluded file: ${relPath}`);
  }
}

/**
 * 审核合入目标路径：无 `.md` 时补全（与 04 §3.12 一致）
 * @param suggestedPath 投稿建议路径
 * @param explicit 查询或请求显式路径
 * @returns 补全后的相对路径；空白时为 null
 */
export function normalizeReviewTargetPath(
  suggestedPath: string | null | undefined,
  explicit?: string | null,
): string | null {
  const raw = (explicit?.trim() || suggestedPath?.trim() || '').trim();
  if (raw.length === 0) return null;
  const lower = raw.toLowerCase();
  return lower.endsWith('.md') ? raw : `${raw}.md`;
}

/**
 * 规范化后的合入路径能否写入正式库。
 * 穿越、隐藏段、排除目录与非 markdown 一律拒绝，调用方据此把 formal 置空。
 * @param relPath 已补 `.md` 的相对路径
 * @returns 允许写入时为 true
 */
export function acceptReviewTargetPath(relPath: string): boolean {
  try {
    assertWritableRelPath(relPath, 'doc');
    return true;
  } catch (err) {
    if (err instanceof KbPathError) return false;
    throw err;
  }
}

/**
 * 投稿建议路径：与排除/穿越纪律一致；不要求 `.md`、不解析正式库
 * @param relPath vault 内建议相对路径
 * @throws KbPathError
 */
export function assertSuggestedPath(relPath: string): void {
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
    if (seg.startsWith('.')) {
      throw new KbPathError(`hidden path segment: ${relPath}`);
    }
    if (EXCLUDED_DIRS.includes(seg)) {
      throw new KbPathError(`excluded path segment: ${relPath}`);
    }
  }
  const base = segments[segments.length - 1]!;
  if (EXCLUDED_FILES.includes(base)) {
    throw new KbPathError(`excluded file: ${relPath}`);
  }
}
