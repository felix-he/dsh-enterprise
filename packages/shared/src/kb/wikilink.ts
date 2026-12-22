/**
 * @file wikilink 名称索引与三级解析
 * @desc 客户端 Obsidian 惯例：相对路径未命中时补 `.md`；服务端 resolve 不补扩展名。
 * @author felix-he
 */

export interface KbTreeNodeLike {
  type: string;
  path?: string;
  children?: KbTreeNodeLike[];
}

export interface WikiNameIndex {
  paths: Set<string>;
  byBasename: Map<string, string[]>;
}

export function basenameOf(path: string): string {
  const i = path.lastIndexOf('/');
  return i === -1 ? path : path.slice(i + 1);
}

/** tree 端点数据 → 名称索引；非法节点跳过 */
export function buildNameIndex(treeNodes: KbTreeNodeLike[] | undefined): WikiNameIndex {
  const paths = new Set<string>();
  const byBasename = new Map<string, string[]>();
  const walk = (nodes: KbTreeNodeLike[] | undefined): void => {
    if (!Array.isArray(nodes)) return;
    for (const node of nodes) {
      if (!node || typeof node.path !== 'string' || node.path === '') continue;
      if (node.type === 'md') {
        paths.add(node.path);
        const base = basenameOf(node.path);
        const list = byBasename.get(base);
        if (list) list.push(node.path);
        else byBasename.set(base, [node.path]);
      } else if (node.type === 'dir') {
        walk(node.children);
      }
    }
  };
  walk(treeNodes);
  return { paths, byBasename };
}

function shorterPathFirst(a: string, b: string): number {
  const segA = a.split('/').length;
  const segB = b.split('/').length;
  return segA - segB || (a < b ? -1 : a > b ? 1 : 0);
}

/** 三级解析；未命中 → null */
export function resolveWikiLink(index: WikiNameIndex | null, target: string): string | null {
  if (!index || typeof target !== 'string' || target === '') return null;
  if (index.paths.has(target)) return target;
  if (index.paths.has(`${target}.md`)) return `${target}.md`;
  const base = basenameOf(target);
  let candidates = index.byBasename.get(base);
  if (!candidates && !/\.md$/i.test(base)) candidates = index.byBasename.get(`${base}.md`);
  if (!candidates || candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0] ?? null;
  return [...candidates].sort(shorterPathFirst)[0] ?? null;
}

/** frontmatter YAML 中取 title（裸值 / 引号值） */
export function frontmatterTitle(frontmatter: string | null | undefined): string | null {
  if (typeof frontmatter !== 'string') return null;
  for (const line of frontmatter.split('\n')) {
    const m = line.match(/^\s*title\s*:\s*(.*?)\s*$/);
    if (m) {
      const raw = m[1] ?? '';
      if (raw === '') return null;
      const quoted = raw.match(/^(['"])(.*)\1$/);
      return quoted ? (quoted[2] ?? null) : raw;
    }
  }
  return null;
}
