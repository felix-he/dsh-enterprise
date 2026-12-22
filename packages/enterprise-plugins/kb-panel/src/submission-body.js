/**
 * @file 投稿预览正文
 * @desc 渲染前去掉文首 YAML frontmatter，避免分隔行被当成水平线与 setext 标题。
 * @author felix-he
 */

/**
 * 去掉文首成对的 `---` frontmatter，只留正文。
 * 未闭合或不是行首围栏时原样返回。
 * @param {string} raw 提交版全文
 * @returns {string} 供 Markdown 渲染的正文
 */
export function stripLeadingFrontmatter(raw) {
  if (typeof raw !== 'string') return '';
  const match = raw.match(/^---\r?\n[\s\S]*?\r?\n---[ \t]*\r?\n?/);
  if (!match) return raw;
  return raw.slice(match[0].length).replace(/^\r?\n+/, '');
}
