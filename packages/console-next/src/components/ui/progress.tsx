/**
 * @file 进度条原语
 * @desc shadcn 生成；按研发标准 §6.4 / 原型 .bar-track 覆盖：轨道 h-1.5 bg-muted，指示条 tone
 *   neutral（前景色）/ warn / danger，供 BarList 分布条逐行使用。
 *   value 为 null 时不定态：不写百分比，指示条循环滑动（§10.3，无 taskId 禁止伪造进度）
 * @author TraeCode
 */
import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';
import { Progress as ProgressPrimitive } from 'radix-ui';

const indicatorVariants = cva('h-full w-full flex-1 rounded-full transition-all', {
  variants: {
    tone: {
      neutral: 'bg-foreground',
      warn: 'bg-warn',
      danger: 'bg-danger',
    },
  },
  defaultVariants: {
    tone: 'neutral',
  },
});

function Progress({
  className,
  value,
  tone,
  ...props
}: React.ComponentProps<typeof ProgressPrimitive.Root> & VariantProps<typeof indicatorVariants>) {
  const indeterminate = value == null;
  return (
    <ProgressPrimitive.Root
      data-slot="progress"
      className={cn('relative h-1.5 w-full overflow-hidden rounded-full bg-muted', className)}
      value={indeterminate ? null : value}
      {...props}
    >
      <ProgressPrimitive.Indicator
        data-slot="progress-indicator"
        className={cn(
          indeterminate
            ? 'h-full w-1/3 flex-none animate-progress-indeterminate rounded-full bg-foreground'
            : indicatorVariants({ tone }),
        )}
        style={indeterminate ? undefined : { transform: `translateX(-${100 - (value ?? 0)}%)` }}
      />
    </ProgressPrimitive.Root>
  );
}

export { Progress };
