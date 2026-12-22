/**
 * @file 内存检索索引
 * @desc 每 vault 一个 FlexSearch Index（id = vault 内相对 path）+ 文档 / tree 缓存；
 *   CJK 2-gram tokenizer 独立导出 = 引擎切换预留点。
 * @author felix-he
 */
import { Index } from 'flexsearch';
import type { KbDoc, KbTreeNode } from './scanner.js';

export interface KbHit {
  path: string;
  title: string;
  snippet: string;
  score: number;
  sha256: string;
  bytes: number;
}

const CJK_RUN_RE = /[\u4e00-\u9fff\u3400-\u4dbf]+/g;
const WORD_RE = /[\p{L}\p{N}_]+/gu;

/**
 * CJK 2-gram 切词：
 * - 先按 CJK 连续段（基本区 \u4e00-\u9fff + 扩展A \u3400-\u4dbf）与非 CJK 段切分；
 * - CJK 段：长度 1 → 单字；≥2 → 全部相邻 2-gram（「视觉质检」→ 视觉/觉质/质检，
 *   短语连续命中即等价 substring 匹配，规避 CJK 无空词界问题）；
 * - 非 CJK 段：/[\p{L}\p{N}_]+/u 取词并小写化（ASCII 词精确匹配）
 * @param text 待切词文本
 * @returns token 列表
 */
export function cjkTokenize(text: string): string[] {
  const tokens: string[] = [];
  let last = 0;
  for (const m of text.matchAll(CJK_RUN_RE)) {
    const start = m.index ?? 0;
    pushWordTokens(text.slice(last, start), tokens);
    const seg = m[0];
    if (seg.length === 1) tokens.push(seg);
    else for (let i = 0; i + 1 < seg.length; i++) tokens.push(seg.slice(i, i + 2));
    last = start + seg.length;
  }
  pushWordTokens(text.slice(last), tokens);
  return tokens;
}

function pushWordTokens(text: string, out: string[]): void {
  for (const m of text.matchAll(WORD_RE)) out.push(m[0].toLowerCase());
}

/**
 * FlexSearch 0.8.212：自定义切词函数按其类型声明经 IndexOptions.encode 接线
 * （tokenize 选项仅接受内置策略字符串；encode 函数对索引文本与查询串同源生效），
 * 等价于文档口径的「tokenize: cjkTokenize」自定义分词
 * @returns 新建空索引
 */
function newVaultIndex(): Index {
  return new Index({ encode: cjkTokenize });
}

interface VaultEntry {
  index: Index;
  docs: Map<string, KbDoc>; // path → doc（search 命中的溯源字段来源）
  tree: KbTreeNode[] | null;
}

// 打分与 snippet 常量
const BASE_SCORE = 1000; // 命中序号降权基分（FlexSearch 相关序在前基分高）
const TITLE_BONUS = 100; // title 含查询原文
const FILENAME_BONUS = 50; // 文件名（basename 去 .md）含查询原文
const SNIPPET_RADIUS = 50; // 首个命中 token 前后窗口半径（字符）
const SNIPPET_HEAD = 50; // 无命中时正文头部长度

/**
 * vault 级索引注册表（vaultId → Index + docs/tree 缓存）
 */
export class KbIndexRegistry {
  private vaults = new Map<string, VaultEntry>();

  /**
   * 重建某 vault 索引：索引文本 = title + frontmatter + content
   * （frontmatter 的 tags/aliases 参与检索）；tree 置空由 setTree 另行注入
   * @param vaultId vault 业务键
   * @param docs 扫描产出的文档列表
   */
  rebuild(vaultId: string, docs: KbDoc[]): void {
    const entry = this.ensure(vaultId);
    const index = newVaultIndex();
    const docMap = new Map<string, KbDoc>();
    for (const doc of docs) {
      index.add(doc.path, `${doc.title}\n${doc.frontmatter ?? ''}\n${doc.content}`);
      docMap.set(doc.path, doc);
    }
    entry.index = index;
    entry.docs = docMap;
    entry.tree = null;
  }

  setTree(vaultId: string, tree: KbTreeNode[]): void {
    this.ensure(vaultId).tree = tree;
  }

  getTree(vaultId: string): KbTreeNode[] | null {
    return this.vaults.get(vaultId)?.tree ?? null;
  }

  /** 索引内全部文档（治理入链扫描等只读用途） */
  listDocs(vaultId: string): KbDoc[] {
    const entry = this.vaults.get(vaultId);
    if (!entry) return [];
    return [...entry.docs.values()];
  }

  remove(vaultId: string): void {
    this.vaults.delete(vaultId);
  }

  /**
   * 单篇写入后更新索引项（title + frontmatter + content）
   * @param vaultId vault 业务键
   * @param doc 扫描口径文档
   */
  upsertDoc(vaultId: string, doc: KbDoc): void {
    const entry = this.ensure(vaultId);
    const text = `${doc.title}\n${doc.frontmatter ?? ''}\n${doc.content}`;
    if (entry.docs.has(doc.path)) {
      entry.index.update(doc.path, text);
    } else {
      entry.index.add(doc.path, text);
    }
    entry.docs.set(doc.path, doc);
  }

  /**
   * 单篇删除后从索引移除
   * @param vaultId vault 业务键
   * @param relPath vault 内相对路径
   */
  removeDoc(vaultId: string, relPath: string): void {
    const entry = this.vaults.get(vaultId);
    if (!entry) return;
    if (entry.docs.has(relPath)) {
      entry.index.remove(relPath);
      entry.docs.delete(relPath);
    }
  }

  /**
   * 清空索引：传 vaultId 清单个，不传清全部
   * @param vaultId 可选；缺省清全部
   */
  clear(vaultId?: string): void {
    if (vaultId === undefined) this.vaults.clear();
    else this.vaults.delete(vaultId);
  }

  /**
   * 关键词检索：多 token AND 命中后按相关序 + title/文件名加成排序，截断至 limit
   * @param vaultId vault 业务键
   * @param query 检索词（经同一 tokenizer 切分）
   * @param limit 结果上限
   * @returns 命中列表（含 snippet 与溯源字段）
   */
  search(vaultId: string, query: string, limit: number): KbHit[] {
    const entry = this.vaults.get(vaultId);
    if (!entry) return [];
    const tokens = cjkTokenize(query);
    if (tokens.length === 0) return [];
    // 多 token join(' ') 后经同一 tokenizer 切分（2-gram 间空格断段，各 token 原样保持）；
    // FlexSearch 默认 AND 语义：任一 token 缺失即不命中。limit*3 预留加成排序后的截断余量
    const ids = entry.index.search(tokens.join(' '), { limit: limit * 3 });
    const hits: KbHit[] = [];
    ids.forEach((id, i) => {
      const doc = entry.docs.get(String(id));
      if (!doc) return;
      let score = BASE_SCORE - i;
      if (doc.title.includes(query)) score += TITLE_BONUS;
      const fileName = (doc.path.split('/').pop() ?? doc.path).replace(/\.md$/i, '');
      if (fileName.includes(query)) score += FILENAME_BONUS;
      hits.push({
        path: doc.path,
        title: doc.title,
        snippet: makeSnippet(doc.content, tokens),
        score,
        sha256: doc.sha256,
        bytes: doc.bytes,
      });
    });
    hits.sort((a, b) => b.score - a.score);
    return hits.slice(0, limit);
  }

  private ensure(vaultId: string): VaultEntry {
    let entry = this.vaults.get(vaultId);
    if (!entry) {
      entry = { index: newVaultIndex(), docs: new Map(), tree: null };
      this.vaults.set(vaultId, entry);
    }
    return entry;
  }
}

/**
 * snippet 提取：在 content 中找任一 token 的首次出现位置（取最早者），取 [pos-50, pos+50]
 * 窗口，越界侧以 '…' 标记；无命中取 content 头 50 字（不复制 frontmatter 块）
 * @param content 文档正文
 * @param tokens 检索 token 列表
 * @returns 片段文本
 */
function makeSnippet(content: string, tokens: string[]): string {
  let pos = -1;
  for (const t of tokens) {
    const p = content.indexOf(t);
    if (p !== -1 && (pos === -1 || p < pos)) pos = p;
  }
  if (pos === -1) return content.slice(0, SNIPPET_HEAD);
  const start = Math.max(0, pos - SNIPPET_RADIUS);
  const end = Math.min(content.length, pos + SNIPPET_RADIUS);
  return (start > 0 ? '…' : '') + content.slice(start, end) + (end < content.length ? '…' : '');
}

export const kbIndexes = new KbIndexRegistry();
