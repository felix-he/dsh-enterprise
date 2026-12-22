/**
 * @file 列表条目
 * @desc 研发标准 §6.2：卡片内「语义点 + 标题 + 说明 + 元信息 + 右侧动作」条目，原生 li 组合。
 *   形态照原型 .list-item：py-3 px-4、gap 10、下边框（末项无），点 6px 顶距 7；标题 14/20 500，
 *   说明 12/16 muted 顶距 2，元信息 12/16 muted 等宽 顶距 4；动作顶对齐不收缩。
 *   调用方以 <ul> 包裹多个条目；点仅装饰，语义由标题文字承担
 * @author TraeCode
 */
import type { ReactNode } from 'react';

import { TONE_DOT_CLASS, type Tone } from '@/lib/status';
import { cn } from '@/lib/utils';

export interface ListItemProps {
  tone: Tone;
  title: ReactNode;
  desc?: ReactNode;
  meta?: ReactNode;
  action?: ReactNode;
}

export function ListItem({ tone, title, desc, meta, action }: ListItemProps) {
  return (
    <li className="flex gap-2.5 border-b px-4 py-3 last:border-b-0">
      <span
        aria-hidden="true"
        className={cn('mt-[7px] size-1.5 shrink-0 rounded-full', TONE_DOT_CLASS[tone])}
      />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium [overflow-wrap:anywhere]">{title}</p>
        {desc ? <p className="mt-0.5 text-xs text-muted-foreground">{desc}</p> : null}
        {meta ? <p className="mt-1 font-mono text-xs text-muted-foreground">{meta}</p> : null}
      </div>
      {action ? <div className="shrink-0 self-start">{action}</div> : null}
    </li>
  );
}
