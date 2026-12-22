/**
 * @file 技能正文标题目录
 * @desc 只收围栏外的 ATX 一至三级标题，顺序与 Markdown 渲染的标题一致。
 * @author TraeCode
 */

export interface SkillOutlineItem {
  depth: 1 | 2 | 3;
  text: string;
  id: string;
}

const FENCE_RE = /^( {0,3})(`{3,}|~{3,})/;
const ATX_RE = /^( {0,3})(#{1,3})[ \t]+(.+?)[ \t]*#*[ \t]*$/;

function slug(text: string): string {
  const base = text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\p{Letter}\p{Number}\-_]+/gu, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return base || 'section';
}

/** 目录跳转后，标题顶边与阅读区上沿之间留出的空隙 */
export const HEADING_SCROLL_GAP = 24;

/**
 * 标题顶边落到阅读区上沿之下，并再留出 gap。
 * 不用 scrollIntoView：标题上边距和对话框的位移都会让落点偏离。
 */
export function alignHeadingScrollTop(
  scrollTop: number,
  paneTop: number,
  headingTop: number,
  paddingTop: number,
  gap = HEADING_SCROLL_GAP,
): number {
  return scrollTop + headingTop - paneTop - paddingTop - gap;
}

interface MdastHeadingTree {
  type: string;
  depth?: number;
  children?: MdastHeadingTree[];
  data?: { hProperties?: Record<string, string> };
}

/** 在 remark 解析阶段写入标题 id，避免渲染期计数被重复调用打乱 */
export function remarkSkillHeadingIds(ids: readonly string[]) {
  return () => (tree: MdastHeadingTree) => {
    let index = 0;
    const assign = (node: MdastHeadingTree) => {
      if (
        node.type === 'heading' &&
        node.depth !== undefined &&
        node.depth >= 1 &&
        node.depth <= 3
      ) {
        const id = ids[index];
        index += 1;
        if (id) {
          const data = (node.data ??= {});
          data.hProperties = { ...data.hProperties, id };
        }
      }
      for (const child of node.children ?? []) assign(child);
    };
    assign(tree);
  };
}

/** 从技能正文抽出目录项；代码围栏内的 # 行不算标题 */
export function extractSkillOutline(markdown: string): SkillOutlineItem[] {
  const used = new Map<string, number>();
  const items: SkillOutlineItem[] = [];
  let fence: { char: string; len: number } | null = null;

  for (const line of markdown.split(/\r?\n/)) {
    const fenceMatch = FENCE_RE.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[2] ?? '';
      if (!fence) {
        fence = { char: marker[0] ?? '`', len: marker.length };
      } else if (marker[0] === fence.char && marker.length >= fence.len) {
        fence = null;
      }
      continue;
    }
    if (fence) continue;

    const heading = ATX_RE.exec(line);
    if (!heading) continue;
    const depth = (heading[2] ?? '').length;
    if (depth < 1 || depth > 3) continue;
    const text = (heading[3] ?? '').trim();
    if (!text) continue;
    const base = slug(text);
    const seen = used.get(base) ?? 0;
    used.set(base, seen + 1);
    const id = seen === 0 ? `skill-h-${base}` : `skill-h-${base}-${seen}`;
    items.push({ depth: depth as 1 | 2 | 3, text, id });
  }

  return items;
}
