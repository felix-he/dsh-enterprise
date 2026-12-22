/**
 * @file 警告条原语
 * @desc shadcn 生成；按研发标准 §6.4 / 原型 .alert 覆盖为横排：图标 16 + 正文（标题 500、说明 12/16 muted）
 *   + 右侧动作（AlertAction，垂直居中）。变体 default（bg-muted/40）/ ok / warn / danger，
 *   语义变体用对应 soft 底与 28% 描边，图标取语义色
 * @author TraeCode
 */
import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const alertVariants = cva(
  'relative flex w-full items-start gap-2.5 rounded-lg border px-3.5 py-3 text-sm [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0',
  {
    variants: {
      variant: {
        default: 'bg-muted/40 text-foreground [&>svg]:text-muted-foreground',
        ok: 'border-ok/28 bg-ok-soft [&>svg]:text-ok',
        warn: 'border-warn/28 bg-warn-soft [&>svg]:text-warn',
        danger: 'border-danger/28 bg-danger-soft [&>svg]:text-danger',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
);

function Alert({
  className,
  variant,
  ...props
}: React.ComponentProps<'div'> & VariantProps<typeof alertVariants>) {
  return (
    <div
      data-slot="alert"
      role="alert"
      className={cn(alertVariants({ variant }), className)}
      {...props}
    />
  );
}

function AlertBody({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="alert-body" className={cn('min-w-0 flex-1', className)} {...props} />;
}

function AlertTitle({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="alert-title" className={cn('font-medium', className)} {...props} />;
}

function AlertDescription({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="alert-description"
      className={cn('mt-0.5 text-xs text-muted-foreground', className)}
      {...props}
    />
  );
}

function AlertAction({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="alert-action"
      className={cn('flex shrink-0 items-center gap-2 self-center', className)}
      {...props}
    />
  );
}

export { Alert, AlertBody, AlertTitle, AlertDescription, AlertAction };
