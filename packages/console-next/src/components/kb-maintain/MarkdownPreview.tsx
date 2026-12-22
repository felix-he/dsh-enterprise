/**
 * @file 维护模块 markdown 预览
 * @desc 只渲染正文；frontmatter 不进预览。样式见 kb-maintain-md.css。
 * @author felix-he
 */
import { useMemo, type ComponentProps } from 'react';
import ReactMarkdown, { defaultUrlTransform, type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkWikiLink from '@flowershow/remark-wiki-link';
import {
  buildNameIndex,
  resolveWikiLink,
  type KbTreeNodeLike,
} from '@dsh-enterprise/shared/kb/wikilink';
import { Button } from '@/components/ui/button';
import type { KbTreeNode } from '@/contracts/kb-maintain';
import { splitNoteSource } from './note-source';
import './kb-maintain-md.css';

const WIKILINK_SCHEME = 'kb-wikilink:';
const EMBED_SCHEME = 'kb-embed:';

const remarkPlugins = [
  remarkGfm,
  [
    remarkWikiLink,
    {
      aliasDivider: '|',
      urlResolver: ({ filePath, isEmbed }: { filePath: string; isEmbed?: boolean }) =>
        isEmbed ? EMBED_SCHEME + filePath : WIKILINK_SCHEME + filePath,
    },
  ],
];

function kbUrlTransform(url: string): string {
  if (url.startsWith(WIKILINK_SCHEME) || url.startsWith(EMBED_SCHEME)) return url;
  return defaultUrlTransform(url);
}

export interface MarkdownPreviewProps {
  markdown: string;
  tree: KbTreeNode[];
  onOpenDoc: (path: string) => void;
}

export function MarkdownPreview({ markdown, tree, onOpenDoc }: MarkdownPreviewProps) {
  const index = useMemo(() => buildNameIndex(tree as KbTreeNodeLike[]), [tree]);
  const { body } = useMemo(() => splitNoteSource(markdown), [markdown]);

  const components = useMemo<Components>(
    () => ({
      a: ({ href, children }) => {
        if (typeof href === 'string' && href.startsWith(WIKILINK_SCHEME)) {
          const target = href.slice(WIKILINK_SCHEME.length);
          const resolved = resolveWikiLink(index, target);
          if (resolved) {
            return (
              <Button
                type="button"
                variant="link"
                className="kb-md-wl"
                onClick={() => onOpenDoc(resolved)}
              >
                {children}
              </Button>
            );
          }
          return <span className="kb-md-wl-miss">{children}</span>;
        }
        if (typeof href === 'string' && href.length > 0) {
          const safe = kbUrlTransform(href);
          if (safe) {
            return (
              <a href={safe} target="_blank" rel="noopener noreferrer">
                {children}
              </a>
            );
          }
        }
        return <span>{children}</span>;
      },
      img: ({ alt, src }) => {
        if (typeof src === 'string' && src.startsWith(EMBED_SCHEME)) {
          return (
            <span className="kb-md-wl-miss" title={src.slice(EMBED_SCHEME.length)}>
              {alt ?? '嵌入附件'}
            </span>
          );
        }
        if (typeof src === 'string' && src.length > 0) {
          return <img src={src} alt={alt ?? ''} />;
        }
        return null;
      },
    }),
    [index, onOpenDoc],
  );

  return (
    <div className="h-full overflow-auto px-6 py-5">
      <article className="kb-maintain-md">
        <ReactMarkdown
          remarkPlugins={remarkPlugins as ComponentProps<typeof ReactMarkdown>['remarkPlugins']}
          urlTransform={kbUrlTransform}
          components={components}
        >
          {body || '（空文档）'}
        </ReactMarkdown>
      </article>
    </div>
  );
}
