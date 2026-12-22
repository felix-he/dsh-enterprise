/**
 * @file 关键值表
 * @desc 研发标准 §6.2 / §6.5：Sheet 详情的字段表，原生 dl 组合；形态照原型 .kv：两列 118px + 自适应、
 *   行距 10 列距 16，dt 12/20 muted，dd 14/20 任意处断行。copy 字段经 CopyableText 渲染，
 *   复制内容与显示内容一致；空值统一渲染「—」
 * @author TraeCode
 */
import type { ReactNode } from 'react';

import { CopyableText } from '@/components/common/CopyableText';
import { cn } from '@/lib/utils';

export interface KeyValueItem {
  label: string;
  /** 展示值；string 为空或 null / undefined 时渲染 — */
  value: ReactNode;
  /** 等宽字体（版本、散列、路径、标识） */
  mono?: boolean;
  /** 可复制：传入复制内容（与显示内容一致） */
  copy?: string | null;
}

export function KeyValueList({ items }: { items: KeyValueItem[] }) {
  return (
    <dl className="m-0 grid grid-cols-[118px_minmax(0,1fr)] gap-x-4 gap-y-2.5 text-sm">
      {items.map((item) => {
        const empty = item.value === null || item.value === undefined || item.value === '';
        return (
          <div key={item.label} className="contents">
            <dt className="text-xs leading-5 text-muted-foreground">{item.label}</dt>
            <dd
              className={cn(
                'm-0 min-w-0 [overflow-wrap:anywhere]',
                item.mono && 'font-mono text-xs leading-5',
              )}
            >
              {item.copy ? (
                <CopyableText value={item.copy} mono={item.mono} />
              ) : empty ? (
                '—'
              ) : (
                item.value
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
