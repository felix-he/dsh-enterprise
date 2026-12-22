/**
 * @file wikilink 入链扫描
 * @desc 从正文提取 [[...]] / ![[...]]，按名称索引判定是否指向指定 doc path。
 * @author felix-he
 */
import {
  buildNameIndex,
  resolveWikiLink,
  type KbTreeNodeLike,
  type WikiNameIndex,
} from './wikilink.js';

const WIKI_RE = /!?\[\[([^\]|#]+)(?:#[^\]]+)?(?:\|[^\]]+)?\]\]/g;

export interface BacklinkHit {
  fromPath: string;
  raw: string;
  target: string;
  snippet: string;
}

function snippetAround(content: string, index: number, raw: string): string {
  const start = Math.max(0, index - 40);
  const end = Math.min(content.length, index + raw.length + 40);
  return (start > 0 ? '…' : '') + content.slice(start, end) + (end < content.length ? '…' : '');
}

function targetPointsToDoc(index: WikiNameIndex, wikiTarget: string, docPath: string): boolean {
  const trimmed = wikiTarget.trim();
  if (trimmed === docPath || trimmed === docPath.replace(/\.md$/i, '')) return true;
  const resolved = resolveWikiLink(index, trimmed);
  return resolved === docPath;
}

/**
 * 扫描库内 md 正文，列出仍指向 `targetPath` 的 wikilink
 * @param docs 含 path 与正文（frontmatter 之后或全文均可，调用方统一口径）
 * @param tree md 文件树（建索引用）
 * @param targetPath 被引用的 vault 内相对路径
 */
export function findBacklinks(
  docs: { path: string; content: string }[],
  tree: KbTreeNodeLike[],
  targetPath: string,
): BacklinkHit[] {
  const index = buildNameIndex(tree);
  const hits: BacklinkHit[] = [];
  for (const doc of docs) {
    if (doc.path === targetPath) continue;
    WIKI_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = WIKI_RE.exec(doc.content)) !== null) {
      const raw = m[0];
      const target = (m[1] ?? '').trim();
      if (!target) continue;
      if (!targetPointsToDoc(index, target, targetPath)) continue;
      hits.push({
        fromPath: doc.path,
        raw,
        target,
        snippet: snippetAround(doc.content, m.index, raw),
      });
    }
  }
  hits.sort(
    (a, b) => a.fromPath.localeCompare(b.fromPath, 'zh') || a.raw.localeCompare(b.raw, 'zh'),
  );
  return hits;
}
