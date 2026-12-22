/**
 * @file 发布链
 * @desc 研发标准 §6.2：总览「内容 → 装配包 → 桌面 → 终端」四节点链，由原生有序列表 + StatusDot 语义点 +
 *   lucide 箭头组合。形态照原型 .chain-body / .chain-node：节点 py-2.5 px-3、描边、bg-muted/35；
 *   顶部 12/16 muted 带语义点，值 16 600 单行截断，说明 12/16 muted 单行截断。
 *   视口 ≤ 1360px 时节点按 220px 基准换行并隐藏箭头（原型断点）
 * @author TraeCode
 */
import { Fragment, type ReactNode } from 'react';
import { ChevronRightIcon } from 'lucide-react';

import { TONE_DOT_CLASS, type Tone } from '@/lib/status';
import { cn } from '@/lib/utils';

export interface ChainNode {
  key: string;
  label: string;
  tone: Tone;
  value: string;
  meta?: string;
  /** 值旁徽标（如「接口待补齐」） */
  badge?: ReactNode;
}

export interface ChainProps {
  nodes: ChainNode[];
  /** 列表的无障碍名称 */
  label: string;
}

export function Chain({ nodes, label }: ChainProps) {
  return (
    <ol aria-label={label} className="flex items-stretch gap-2 p-4 max-[1360px]:flex-wrap">
      {nodes.map((node, index) => (
        <Fragment key={node.key}>
          {index > 0 ? (
            <li
              aria-hidden="true"
              className="flex flex-none items-center text-muted-foreground max-[1360px]:hidden"
            >
              <ChevronRightIcon size={16} />
            </li>
          ) : null}
          <li className="min-w-0 flex-1 rounded-md border bg-muted/35 px-3 py-2.5 max-[1360px]:basis-[220px]">
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span
                aria-hidden="true"
                className={cn('size-1.5 shrink-0 rounded-full', TONE_DOT_CLASS[node.tone])}
              />
              {node.label}
            </div>
            <div className="mt-1.5 flex min-w-0 items-center gap-1.5">
              <span className="truncate text-title font-semibold tabular-nums" title={node.value}>
                {node.value}
              </span>
              {node.badge}
            </div>
            {node.meta ? (
              <div className="mt-0.5 truncate text-xs text-muted-foreground" title={node.meta}>
                {node.meta}
              </div>
            ) : null}
          </li>
        </Fragment>
      ))}
    </ol>
  );
}
