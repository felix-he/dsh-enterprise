/**
 * @file 维护页源码与预览正文拆分
 * @desc 预览不渲染 YAML frontmatter；源码编辑仍保留全文。
 * @author felix-he
 */

export interface NoteParts {
  frontmatter: string | null;
  body: string;
  title: string | null;
}

/** 从整篇源码拆出 frontmatter 与正文；title 取 frontmatter.title，否则首个 H1 */
export function splitNoteSource(raw: string): NoteParts {
  let frontmatter: string | null = null;
  let body = raw;
  if (raw.startsWith('---')) {
    const end = raw.indexOf('\n---', 3);
    if (end !== -1) {
      frontmatter = raw
        .slice(4, end)
        .replace(/^\r?\n/, '')
        .replace(/\r?\n$/, '');
      body = raw.slice(end + 4).replace(/^\r?\n+/, '');
    }
  }
  let title: string | null = null;
  if (frontmatter) {
    for (const line of frontmatter.split('\n')) {
      const m = line.match(/^\s*title\s*:\s*(.*?)\s*$/);
      if (!m) continue;
      const value = (m[1] ?? '').replace(/^(['"])(.*)\1$/, '$2');
      if (value) title = value;
      break;
    }
  }
  if (!title) {
    for (const line of body.split('\n')) {
      if (line.startsWith('# ')) {
        title = line.slice(2).trim() || null;
        break;
      }
    }
  }
  return { frontmatter, body, title };
}
