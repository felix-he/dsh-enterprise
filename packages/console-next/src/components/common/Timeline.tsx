/**
 * @file 时间线 / 步骤条
 * @desc 组成：原生 ol（§6.2 白名单，只读）。两种形态照原型：
 *   - events（.timeline / .tl-*）：条目左边框为连接线（末项无），7px 语义点、标题 14/20、元信息 12/16 muted；
 *   - steps（.steps / .step-*）：14px 圆点，done 实心前景色 + 9px 对勾、active 前景色描边、pending 默认描边；
 *     标题 13/18、元信息 12/16 muted，步骤间距 10。
 *   圆点仅装饰（aria-hidden）；步骤状态经视觉隐藏文本告知读屏（不以颜色为唯一指示，§11.5）
 * @author TraeCode
 */
import type { ReactNode } from 'react';
import { CheckIcon } from 'lucide-react';

import { TONE_DOT_CLASS, type Tone } from '@/lib/status';
import { cn } from '@/lib/utils';

export interface TimelineEvent {
  key: string;
  title: ReactNode;
  meta?: ReactNode;
  tone?: Tone;
  /** 标题为标识（版本号等）时等宽 */
  mono?: boolean;
  /** 可选点击，用于版本切换等 */
  onClick?: () => void;
}

export type StepState = 'done' | 'active' | 'pending';

export interface TimelineStep {
  key: string;
  title: ReactNode;
  meta?: ReactNode;
  state: StepState;
}

export type TimelineProps =
  | { variant?: 'events'; items: TimelineEvent[]; className?: string }
  | { variant: 'steps'; items: TimelineStep[]; className?: string };

const STEP_STATE_TEXT: Record<StepState, string> = {
  done: '已完成',
  active: '进行中',
  pending: '未开始',
};

const STEP_DOT_CLASS: Record<StepState, string> = {
  done: 'border-foreground bg-foreground text-background',
  active: 'border-foreground bg-background text-transparent',
  pending: 'border-border bg-background text-transparent',
};

export function Timeline(props: TimelineProps) {
  if (props.variant === 'steps') {
    return (
      <ol className={cn('flex flex-col gap-2.5', props.className)}>
        {props.items.map((step) => (
          <li key={step.key} className="flex items-start gap-2">
            <span
              aria-hidden="true"
              className={cn(
                'mt-px grid size-3.5 flex-none place-items-center rounded-full border',
                STEP_DOT_CLASS[step.state],
              )}
            >
              {step.state === 'done' ? <CheckIcon className="size-[9px]" strokeWidth={3} /> : null}
            </span>
            <div className="min-w-0">
              <p className="text-meta">
                <span className="sr-only">{`${STEP_STATE_TEXT[step.state]}：`}</span>
                {step.title}
              </p>
              {step.meta ? <p className="text-xs text-muted-foreground">{step.meta}</p> : null}
            </div>
          </li>
        ))}
      </ol>
    );
  }

  return (
    <ol className={cn('flex flex-col', props.className)}>
      {props.items.map((event) => (
        <li
          key={event.key}
          className={cn(
            'relative ml-1 border-l pb-4 pl-[18px] last:border-l-transparent last:pb-0',
            event.onClick && 'cursor-pointer rounded-md hover:bg-muted/40',
          )}
          onClick={event.onClick}
          onKeyDown={
            event.onClick
              ? (e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    event.onClick?.();
                  }
                }
              : undefined
          }
          role={event.onClick ? 'button' : undefined}
          tabIndex={event.onClick ? 0 : undefined}
        >
          <span
            aria-hidden="true"
            className={cn(
              'absolute top-1 -left-1 size-[7px] rounded-full',
              TONE_DOT_CLASS[event.tone ?? 'neutral'],
            )}
          />
          <p className={cn('text-sm', event.mono && 'font-mono')}>{event.title}</p>
          {event.meta ? <p className="text-xs text-muted-foreground">{event.meta}</p> : null}
        </li>
      ))}
    </ol>
  );
}
