/**
 * @file 技能正文 Markdown
 * @desc 只读渲染技能 Markdown 正文，不绑定知识库 wikilink 解析；样式见 markdown-body.css。
 *   标题 id 在 remark 解析时写入，与目录顺序一致。
 * @author TraeCode
 */
import type { Components } from 'react-markdown';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

import { remarkSkillHeadingIds } from '@/components/common/skill-outline';
import './markdown-body.css';

const markdownComponents: Components = {
  table: ({ children }) => (
    <div className="markdown-body-table-wrap">
      <table>{children}</table>
    </div>
  ),
};

export function MarkdownBody({ body, headingIds }: { body: string; headingIds?: string[] }) {
  const ids = headingIds ?? [];
  return (
    <div className="markdown-body">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkSkillHeadingIds(ids)]}
        components={markdownComponents}
      >
        {body}
      </ReactMarkdown>
    </div>
  );
}
