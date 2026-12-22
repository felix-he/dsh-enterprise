/**
 * @file 指标卡
 * @desc 研发标准 §6.2 / §6.1：由 Card 原语（Card / CardHeader / CardTitle / CardContent）组合，
 *       不重写原语内部结构。形态照原型 assets/app.css 的 .metric：无头体分隔线、四周内边距 16px、
 *       标签 12/16 muted（可带 6px 语义点）、值 28/36/600/-0.02em/tabular-nums、单位 12/16/500 muted、
 *       值与标签间距 8px、提示 12/16 muted。emphasis 对应原型 metric--danger / --warn / value--ok 的值着色；
 *       首次加载时值位渲染 h-9 w-16 骨架（§5.5）
 * @author TraeCode
 */
import type { ReactNode } from 'react';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { TONE_DOT_CLASS, type Tone } from '@/lib/status';
import { cn } from '@/lib/utils';

export interface MetricCardProps {
  /** 指标名（12/16 muted） */
  label: string;
  /** 指标值（text-metric，等宽表型数字） */
  value: string;
  /** 值后的单位（条 / 项 / 台） */
  unit?: string;
  /** 标签前语义点；缺省不渲染 */
  dot?: Tone;
  /** 值着色 */
  emphasis?: Exclude<Tone, 'neutral'>;
  /** 值下方的提示小字（12/16 muted） */
  hint?: string;
  /** 值右侧徽标槽（Badge 等原语） */
  badge?: ReactNode;
  loading?: boolean;
}

const EMPHASIS_CLASS: Record<Exclude<Tone, 'neutral'>, string> = {
  ok: 'text-ok',
  warn: 'text-warn',
  danger: 'text-danger',
};

export function MetricCard({
  label,
  value,
  unit,
  dot,
  emphasis,
  hint,
  badge,
  loading,
}: MetricCardProps) {
  return (
    <Card>
      {/* 原型 .metric 无头体分隔线：覆盖 CardHeader 默认的 border-b 与 py-3.5（§5.3 允许组合件经 className 定制） */}
      <CardHeader className="border-b-0 px-4 pt-4 pb-0">
        <CardTitle className="flex items-center gap-1.5 text-xs font-normal tracking-normal text-muted-foreground">
          {dot ? (
            <span
              aria-hidden="true"
              className={cn('size-1.5 shrink-0 rounded-full', TONE_DOT_CLASS[dot])}
            />
          ) : null}
          {label}
        </CardTitle>
      </CardHeader>
      <CardContent className="px-4 pt-2 pb-4">
        {loading ? (
          <Skeleton className="h-9 w-16" />
        ) : (
          <div className="flex items-baseline gap-1">
            <span
              className={cn(
                'truncate text-metric font-semibold tracking-[-0.02em] tabular-nums',
                emphasis && EMPHASIS_CLASS[emphasis],
              )}
            >
              {value}
            </span>
            {unit ? (
              <small className="text-xs font-medium text-muted-foreground">{unit}</small>
            ) : null}
            {badge}
          </div>
        )}
        {hint && !loading ? (
          <p className="mt-1 truncate text-xs text-muted-foreground" title={hint}>
            {hint}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
