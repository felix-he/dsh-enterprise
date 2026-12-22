/**
 * @file vault 扫描与解析
 * @desc 文档（frontmatter/title/sha256/bytes）+ 附件清单 + 文件树 + 引用三级解析；
 *   loader 装载与 tree/docs/search 端点共用（title 提取统一实现于此）；
 *   resolve 端点共用全量文件清单与三级解析（wikilink 与附件引用解析契约）。
 * @author felix-he
 */
import { createHash } from 'node:crypto';
import { readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { EXCLUDED_DIRS, EXCLUDED_FILES } from './loader.js';
import { resolveVaultPath, vaultDir } from './store.js';

export interface KbDoc {
  path: string; // vault 内 posix 相对路径（'/' 连接）
  title: string;
  frontmatter: string | null; // 分隔行之间的原文 YAML（含尾换行），无则 null
  content: string; // frontmatter 之后的正文原文（[[wikilink]] 原样，解析归客户端）
  sha256: string; // 整文件字节指纹（frontmatter + 正文）
  bytes: number;
}

export interface KbAsset {
  path: string;
  bytes: number;
}

export interface KbTreeNode {
  name: string;
  path: string;
  type: 'dir' | 'md';
  title?: string; // 仅 md 节点
  children?: KbTreeNode[]; // 仅 dir 节点
}

export interface ScanResult {
  docs: KbDoc[];
  assets: KbAsset[];
  tree: KbTreeNode[];
}

/**
 * frontmatter 拆分：首行为 '---' 且存在下一个独立 '---' 行（其后为行首/EOF）→
 * 取两分隔行之间的原文 YAML（不含分隔行）；否则 frontmatter=null、content=全文
 * （残缺分隔行按无 frontmatter 处理；容忍 \r\n 行尾）
 * @param raw 文件全文
 * @returns frontmatter 原文（含尾换行，无则 null）与正文
 */
export function splitFrontmatter(raw: string): { frontmatter: string | null; content: string } {
  const firstLineEnd = raw.indexOf('\n');
  if (firstLineEnd === -1) return { frontmatter: null, content: raw };
  if (raw.slice(0, firstLineEnd).replace(/\r$/, '') !== '---') {
    return { frontmatter: null, content: raw };
  }
  let idx = firstLineEnd + 1;
  for (;;) {
    const lineEnd = raw.indexOf('\n', idx);
    const lineEndOrEof = lineEnd === -1 ? raw.length : lineEnd;
    const line = raw.slice(idx, lineEndOrEof).replace(/\r$/, '');
    if (line === '---') {
      return {
        frontmatter: raw.slice(firstLineEnd + 1, idx),
        content: lineEnd === -1 ? '' : raw.slice(lineEnd + 1),
      };
    }
    if (lineEnd === -1) return { frontmatter: null, content: raw };
    idx = lineEnd + 1;
  }
}

/**
 * title 提取：正文首个 H1（'# ' 开头行）的文本；无 H1 时取文件名去 .md 扩展名
 * @param relPath vault 内相对路径
 * @param content 正文（frontmatter 之后）
 * @returns 文档标题
 */
export function extractTitle(relPath: string, content: string): string {
  for (const line of content.split('\n')) {
    const text = line.replace(/\r$/, '');
    if (text.startsWith('# ')) return text.slice(2).trim();
  }
  const base = relPath.split('/').pop() ?? relPath;
  return base.replace(/\.md$/i, '');
}

/**
 * vault 全量文件清单（.md 文档 + 全部附件；排除规则与 scanVault 一致，不读文件内容）：
 * resolve 端点三级解析的输入——tree 只含 .md，引用解析需要 md + 附件全集
 * @param vaultId vault 业务键
 * @returns posix 相对路径列表
 */
export async function listVaultFiles(vaultId: string): Promise<string[]> {
  const root = vaultDir(vaultId); // vaultId 非法 → KbPathError
  const paths: string[] = [];
  const walk = async (dir: string, rel: string): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const relPath = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        // 跳过 EXCLUDED_DIRS 与隐藏目录（含 .staging-* 残留，同 scanVault）
        if (EXCLUDED_DIRS.includes(entry.name) || entry.name.startsWith('.')) continue;
        await walk(join(dir, entry.name), relPath);
      } else if (entry.isFile()) {
        if (EXCLUDED_FILES.includes(entry.name)) continue;
        paths.push(relPath);
      }
    }
  };
  await walk(root, '');
  return paths;
}

export interface KbResolvedRef {
  path: string;
  kind: 'doc' | 'asset'; // .md → doc，其余（含无扩展名）→ asset
}

/**
 * kind 判定与扫描侧 .md 文档口径一致（大小写不敏感）
 * @param path 文件相对路径
 * @returns 'doc' | 'asset'
 */
function kindOf(path: string): 'doc' | 'asset' {
  return path.toLowerCase().endsWith('.md') ? 'doc' : 'asset';
}

/**
 * 引用三级解析（Obsidian shortest-path 语义；匹配一律原样、不补扩展名）：
 * 1) 精确相对路径：ref 原样作为 vault 内相对路径匹配；
 * 2) 全局唯一文件名：按 basename（ref 原样含扩展名）匹配，全 vault 唯一即命中；
 * 3) 最短路径：basename 多处命中取路径段最少者，仍并列取字典序最小（码元序，环境无关的确定性）
 * @param files vault 全量文件清单（listVaultFiles 产出）
 * @param ref 引用字符串（wikilink 目标或附件引用）
 * @returns 命中的 {path, kind}；无命中返回 null
 */
export function resolveRef(files: string[], ref: string): KbResolvedRef | null {
  if (files.includes(ref)) return { path: ref, kind: kindOf(ref) };
  const baseMatches = files.filter((p) => (p.split('/').pop() ?? p) === ref);
  if (baseMatches.length === 0) return null;
  if (baseMatches.length === 1) return { path: baseMatches[0]!, kind: kindOf(baseMatches[0]!) };
  const best = baseMatches.sort(
    (a, b) => a.split('/').length - b.split('/').length || (a < b ? -1 : a > b ? 1 : 0),
  )[0]!;
  return { path: best, kind: kindOf(best) };
}

interface DirScan {
  nodes: KbTreeNode[];
  hasMd: boolean; // 目录（含后代）是否含 md —— 决定目录是否进树
}

/**
 * 全量扫描 vault：md 文档（指纹/标题/frontmatter）+ 附件清单 + 目录树
 * （同级混排按 zh collation 排序；仅含 md 的目录进树）
 * @param vaultId vault 业务键
 * @returns docs / assets / tree
 * @throws KbPathError vaultId 非法
 */
/**
 * 单篇 .md 解析（与 scanVault 单文件分支同源口径）
 * @param vaultId vault 业务键
 * @param relPath vault 内相对路径
 * @returns 解析结果；文件不存在 → null
 */
export async function readKbDocFile(vaultId: string, relPath: string): Promise<KbDoc | null> {
  let abs: string;
  try {
    abs = resolveVaultPath(vaultId, relPath);
  } catch {
    return null;
  }
  if (!relPath.toLowerCase().endsWith('.md')) return null;
  const buf = await readFile(abs).catch(() => null);
  if (buf === null) return null;
  const raw = buf.toString('utf8');
  const { frontmatter, content } = splitFrontmatter(raw);
  const title = extractTitle(relPath, content);
  return {
    path: relPath,
    title,
    frontmatter,
    content,
    sha256: createHash('sha256').update(buf).digest('hex'),
    bytes: buf.length,
  };
}

export async function scanVault(vaultId: string): Promise<ScanResult> {
  const root = vaultDir(vaultId); // vaultId 非法 → KbPathError
  const docs: KbDoc[] = [];
  const assets: KbAsset[] = [];

  const walkDir = async (dir: string, rel: string): Promise<DirScan> => {
    const entries = await readdir(dir, { withFileTypes: true });
    // 同级目录与文件混排，按名称排序（zh collation）
    entries.sort((a, b) => a.name.localeCompare(b.name, 'zh'));
    const nodes: KbTreeNode[] = [];
    let hasMd = false;
    for (const entry of entries) {
      const relPath = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        // 跳过 EXCLUDED_DIRS 与隐藏目录（含 .staging-* 残留）
        if (EXCLUDED_DIRS.includes(entry.name) || entry.name.startsWith('.')) continue;
        const sub = await walkDir(join(dir, entry.name), relPath);
        if (sub.hasMd) {
          nodes.push({ name: entry.name, path: relPath, type: 'dir', children: sub.nodes });
          hasMd = true;
        }
      } else if (entry.isFile()) {
        if (EXCLUDED_FILES.includes(entry.name)) continue;
        if (entry.name.toLowerCase().endsWith('.md')) {
          // 整文件字节指纹（含 frontmatter），与 docs 响应溯源口径一致
          const buf = await readFile(join(dir, entry.name));
          const raw = buf.toString('utf8');
          const { frontmatter, content } = splitFrontmatter(raw);
          const title = extractTitle(relPath, content);
          docs.push({
            path: relPath,
            title,
            frontmatter,
            content,
            sha256: createHash('sha256').update(buf).digest('hex'),
            bytes: buf.length,
          });
          nodes.push({ name: entry.name, path: relPath, type: 'md', title });
          hasMd = true;
        } else {
          const st = await stat(join(dir, entry.name));
          assets.push({ path: relPath, bytes: st.size });
        }
      }
    }
    return { nodes, hasMd };
  };

  const rootScan = await walkDir(root, '');
  return { docs, assets, tree: rootScan.nodes };
}
