/**
 * @file 扩展详情技能正文区
 * @desc 有标题时左侧 200px 目录，右侧正文铺满剩余宽度。点击目录只滚动正文栏，标题停在上沿下方一段空隙处。
 * @author TraeCode
 */
import { useRef, useState } from 'react';

import { SkillMarkdownView } from '@/components/common/SkillMarkdownView';
import { alignHeadingScrollTop, extractSkillOutline } from '@/components/common/skill-outline';
import type { SkillDocumentPayload } from '@/contracts/catalog';
import { cn } from '@/lib/utils';

const INDENT = {
  1: 'pl-2',
  2: 'pl-5',
  3: 'pl-8',
} as const;

export function ExtensionSheetSkillBody({
  skillDocument,
}: {
  skillDocument: SkillDocumentPayload | undefined;
}) {
  const paneRef = useRef<HTMLDivElement>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const doc = skillDocument ?? {
    body: null,
    properties: [],
    modelInvocation: 'undeclared' as const,
    userInvocable: 'undeclared' as const,
  };
  const outline = doc.body ? extractSkillOutline(doc.body) : [];

  if (doc.body === null) {
    return <p className="p-4 text-sm text-muted-foreground">该版本没有可读的 SKILL.md</p>;
  }

  const article = (
    <SkillMarkdownView
      properties={doc.properties}
      body={doc.body}
      headingIds={outline.map((item) => item.id)}
    />
  );

  if (outline.length === 0) {
    return <div className="min-h-0 flex-1 overflow-y-auto p-4">{article}</div>;
  }

  function jump(id: string) {
    setActiveId(id);
    const pane = paneRef.current;
    const target = pane?.querySelector<HTMLElement>(`#${CSS.escape(id)}`);
    if (!pane || !target) return;
    const paddingTop = Number.parseFloat(getComputedStyle(pane).paddingTop) || 0;
    pane.scrollTop = alignHeadingScrollTop(
      pane.scrollTop,
      pane.getBoundingClientRect().top,
      target.getBoundingClientRect().top,
      paddingTop,
    );
  }

  return (
    <div className="flex min-h-0 flex-1">
      <nav aria-label="目录" className="w-[200px] shrink-0 overflow-y-auto border-r px-2 py-3">
        {outline.map((item) => (
          <button
            key={item.id}
            type="button"
            className={cn(
              'block w-full truncate rounded-md py-1 text-left text-sm',
              INDENT[item.depth],
              activeId === item.id ? 'bg-secondary' : 'hover:bg-accent',
            )}
            onClick={() => jump(item.id)}
          >
            {item.text}
          </button>
        ))}
      </nav>
      <div ref={paneRef} className="min-w-0 flex-1 overflow-y-auto">
        <div className="px-6 py-4">{article}</div>
      </div>
    </div>
  );
}
