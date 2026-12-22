/**
 * @file 技能正文阅读
 * @desc 属性表在上，GFM 正文在下。无属性时只渲染正文。
 * @author TraeCode
 */
import { MarkdownBody } from '@/components/common/MarkdownBody';
import { cn } from '@/lib/utils';

export interface SkillMarkdownProperty {
  key: string;
  value: string;
}

export function SkillMarkdownView({
  properties,
  body,
  headingIds,
}: {
  properties: SkillMarkdownProperty[];
  body: string;
  headingIds?: string[];
}) {
  return (
    <>
      {properties.length > 0 ? (
        <dl className="text-sm">
          {properties.map((prop, index) => (
            <div
              key={prop.key}
              className={cn(
                'grid grid-cols-[minmax(0,9rem)_1fr] gap-x-4 gap-y-1 py-2',
                index > 0 && 'border-t border-border',
              )}
            >
              <dt className="text-muted-foreground">{prop.key}</dt>
              <dd className="min-w-0 whitespace-pre-wrap break-words">{prop.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <div className={properties.length > 0 ? 'mt-4' : undefined}>
        <MarkdownBody body={body} headingIds={headingIds} />
      </div>
    </>
  );
}
