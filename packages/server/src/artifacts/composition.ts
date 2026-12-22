/**
 * @file 装配包组成推导与文件预览
 * @desc 治理端透视纯函数层：推导仅依赖已存储产物（DATA_DIR/artifacts/<artifactId>/<version>/
 *   目录），不依赖登记时元数据——历史版本无需重新登记即可透视；本模块不触 DB。
 *   有 enterprise/ 时读 enterprise/plugins、enterprise/presets/enterprise-publish 与根 trim-profile.json；
 *   无 enterprise/ 时回退 profiles/web/presets 与 cordis.patch.yml 的 trim 块。
 * @author felix-he
 */
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { MANIFEST_FILE, parsePatchFile, parseTrimBlockEntries } from '@dsh-enterprise/shared';

export interface CompositionPlugin {
  name: string;
  version: string;
}

export interface CompositionTrimEntry {
  id: string;
  action: 'disable' | 'config';
  // config 摘要（扁平标量，与 trim-profile schema 同域）；disable 条目无该字段
  config?: Record<string, string | number | boolean | null>;
}

export interface CompositionFile {
  path: string; // POSIX 相对路径
  sha256: string;
  size: number;
}

export interface ArtifactComposition {
  plugins: CompositionPlugin[];
  trims: CompositionTrimEntry[];
  desktopVersion: string | null; // null = 历史版本未锁版本锚，容忍呈现「无」
  files: CompositionFile[]; // 签名 manifest.json 的文件树（权威源）
}

export { parseTrimBlockEntries } from '@dsh-enterprise/shared';

function readPluginFromPkg(pkgPath: string, name: string): CompositionPlugin {
  try {
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { version?: unknown };
    return { name, version: typeof pkg.version === 'string' ? pkg.version : '0.0.0' };
  } catch {
    return { name, version: '0.0.0' };
  }
}

/** storeDir 下存在且为目录的 enterprise/ 才走新布局读取根 */
function hasEnterpriseLayout(storeDir: string): boolean {
  const entPath = join(storeDir, 'enterprise');
  if (!existsSync(entPath)) return false;
  try {
    return lstatSync(entPath).isDirectory();
  } catch {
    return false;
  }
}

/** 父目录下每个含 package.json 的子目录 → 插件条目（目录名为 name） */
function collectPluginsFromDir(parentDir: string): CompositionPlugin[] {
  const plugins: CompositionPlugin[] = [];
  if (!existsSync(parentDir)) return plugins;
  try {
    if (!lstatSync(parentDir).isDirectory()) return plugins;
  } catch {
    return plugins;
  }
  for (const name of readdirSync(parentDir)) {
    const pkgPath = join(parentDir, name, 'package.json');
    if (!existsSync(pkgPath)) continue; // 非插件包条目（如 README）跳过
    plugins.push(readPluginFromPkg(pkgPath, name));
  }
  return plugins;
}

function readTrimsFromTrimProfile(storeDir: string): CompositionTrimEntry[] {
  const profilePath = join(storeDir, 'trim-profile.json');
  if (!existsSync(profilePath)) return [];
  try {
    const parsed = JSON.parse(readFileSync(profilePath, 'utf8')) as { patches?: unknown };
    if (!Array.isArray(parsed.patches)) return [];
    return parsed.patches as CompositionTrimEntry[];
  } catch {
    return [];
  }
}

/** legacy：无 enterprise/ 布局时从 patch 全文解析 trim 顶格 id 条目 */
function readTrimsFromCordisPatch(storeDir: string): CompositionTrimEntry[] {
  const patchPath = join(storeDir, 'profiles', 'desktop', 'cordis.patch.yml');
  if (!existsSync(patchPath)) return [];
  const body = parsePatchFile(readFileSync(patchPath, 'utf8')).entryLines.join('\n');
  return parseTrimBlockEntries(body);
}

/**
 * 从装配包存储目录推导组成视图（全部同步读：治理端低频操作）
 * @param storeDir 装配包存储目录
 * @returns plugins / trims / desktopVersion / files
 */
export function deriveComposition(storeDir: string): ArtifactComposition {
  const plugins: CompositionPlugin[] = [];
  let trims: CompositionTrimEntry[];

  if (hasEnterpriseLayout(storeDir)) {
    plugins.push(...collectPluginsFromDir(join(storeDir, 'enterprise', 'plugins')));
    const enterprisePublishPkg = join(
      storeDir,
      'enterprise',
      'presets',
      'enterprise-publish',
      'package.json',
    );
    if (existsSync(enterprisePublishPkg)) {
      plugins.push(readPluginFromPkg(enterprisePublishPkg, 'enterprise-publish'));
    }
    trims = readTrimsFromTrimProfile(storeDir);
  } else {
    plugins.push(...collectPluginsFromDir(join(storeDir, 'profiles', 'web', 'presets')));
    trims = readTrimsFromCordisPatch(storeDir);
  }
  plugins.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)); // 确定性排序

  // 版本锚：build-manifest.json 的 desktopVersion（历史版本可为 null）
  let desktopVersion: string | null = null;
  const buildManifestPath = join(storeDir, 'build-manifest.json');
  if (existsSync(buildManifestPath)) {
    try {
      const bm = JSON.parse(readFileSync(buildManifestPath, 'utf8')) as {
        desktopVersion?: unknown;
      };
      if (typeof bm.desktopVersion === 'string') desktopVersion = bm.desktopVersion;
    } catch {
      // 解析失败容忍呈现 null，不阻断整体透视
    }
  }

  // 文件树：签名 manifest.json 为权威源（其余维度均由实际目录推导）
  let files: CompositionFile[] = [];
  const manifestPath = join(storeDir, MANIFEST_FILE);
  if (existsSync(manifestPath)) {
    try {
      files =
        (JSON.parse(readFileSync(manifestPath, 'utf8')) as { files?: CompositionFile[] }).files ??
        [];
    } catch {
      // 解析失败容忍呈现空树
    }
  }

  return { plugins, trims, desktopVersion, files };
}

// ── 文件预览（路径安全 + 体积/类型策略）──

/**
 * 路径安全违规（路由层转 400；不泄露装配包根外文件系统信息）
 */
export class ArtifactPathError extends Error {}

/**
 * 装配包内相对路径 → 绝对路径（安全校验单点实现，规则同 kb vault 路径纪律）：
 * 1) relPath 非空、长度 ≤512、不含 NUL、不含反斜杠、不以 '/' 开头（拒绝绝对路径）；
 *    URL 编码变体（%2e%2e 等）在解码后统一落入本规则；
 * 2) 按 '/' 切段后不得出现 ''、'.'、'..'（拒绝穿越、空段与规整段）；
 * 3) join + resolve 后必须落在根前缀内（纵深防御，段已规整则恒成立）；
 * 4) lstat 检查：存在且为符号链接 → 拒绝；不存在 → 放行（由调用方按 404 处理）
 * @param root 装配包存储根目录
 * @param relPath 装配包内相对路径
 * @returns 绝对路径
 * @throws ArtifactPathError 非法 / 穿越出根 / 符号链接
 */
export function resolveArtifactFilePath(root: string, relPath: string): string {
  const rootAbs = resolve(root);
  if (
    relPath.length === 0 ||
    relPath.length > 512 ||
    relPath.includes('\0') ||
    relPath.includes('\\') ||
    relPath.startsWith('/')
  ) {
    throw new ArtifactPathError(`invalid artifact path: ${relPath}`);
  }
  const segments = relPath.split('/');
  for (const seg of segments) {
    if (seg === '' || seg === '.' || seg === '..') {
      throw new ArtifactPathError(`invalid artifact path: ${relPath}`);
    }
  }
  const abs = resolve(join(rootAbs, ...segments));
  if (!abs.startsWith(rootAbs + sep)) {
    throw new ArtifactPathError(`path escapes artifact root: ${relPath}`);
  }
  try {
    const st = lstatSync(abs);
    if (st.isSymbolicLink()) throw new ArtifactPathError(`symlink is not allowed: ${relPath}`);
  } catch (err) {
    if (err instanceof ArtifactPathError) throw err;
    // 不存在（ENOENT）→ 放行交由调用方 404；其余错误如实上抛
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  return abs;
}

// 预览体积上限：超出仅返回元信息（内容不下发）
export const PREVIEW_MAX_BYTES = 256 * 1024;

// 文本扩展名白名单：仅白名单内且未超限返回内容，其余（二进制或超限）仅元信息
const PREVIEW_TEXT_EXTS = new Set([
  '.yml',
  '.yaml',
  '.json',
  '.md',
  '.txt',
  '.js',
  '.mjs',
  '.ts',
  '.css',
  '.html',
]);

/**
 * 扩展名取自 basename（目录名含点不误判，如 dir.v2/file → 无扩展名）
 * @param relPath 相对路径
 * @returns 是否白名单文本类型
 */
function isPreviewableText(relPath: string): boolean {
  const base = relPath.slice(relPath.lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  if (dot === -1) return false;
  return PREVIEW_TEXT_EXTS.has(base.slice(dot).toLowerCase());
}

export interface PreviewPayload {
  path: string;
  size: number;
  sha256: string;
  // 文本白名单内且未超限时存在；二进制/超限不返回该字段（仅元信息态）
  content?: string;
}

/**
 * 组装预览载荷（白名单文本且未超限时附 content）
 * @param relPath 相对路径
 * @param buf 文件字节
 * @returns 元信息（+ 可选正文）
 */
export function buildPreview(relPath: string, buf: Buffer): PreviewPayload {
  const payload: PreviewPayload = {
    path: relPath,
    size: buf.length,
    sha256: createHash('sha256').update(buf).digest('hex'),
  };
  if (buf.length <= PREVIEW_MAX_BYTES && isPreviewableText(relPath)) {
    payload.content = buf.toString('utf8');
  }
  return payload;
}
