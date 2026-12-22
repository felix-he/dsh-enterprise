/**
 * @file 按钮原语
 * @desc shadcn 风格源码：variant / size 由 cva 定义；destructive 仅用于 AlertDialog 确认。
 *   深色实心危险按钮文字用 background（深色页面底），不用白字（§3.5）。
 *   焦点为描边变色加 ring-3（§11.1）
 *   禁用态照原型 .btn[disabled]：透明度 0.45 + not-allowed，且不响应悬停底色
 * @author TraeCode
 */
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import * as React from 'react';

import { cn } from '@/lib/utils';

/**
 * 水平内边距只由文字尺寸（default / sm / xs）提供。
 * 图标尺寸只定宽高。base 再带 px 时，固定宽按钮在 border-box 下的内容区会小于图标，SVG 被压到该宽度。
 * 悬停写 not-disabled:hover:（而非 enabled:），asChild 渲染的链接不是表单元素，也要保留悬停。
 */
export const buttonVariants = cva(
  'inline-flex h-9 items-center justify-center gap-1.5 rounded-md border text-sm font-medium whitespace-nowrap transition-[color,background-color,border-color,box-shadow] outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-45',
  {
    variants: {
      variant: {
        default:
          'border-primary bg-primary text-primary-foreground not-disabled:hover:bg-primary/90',
        outline: 'border-input bg-background text-foreground not-disabled:hover:bg-accent',
        ghost:
          'border-transparent bg-transparent text-muted-foreground not-disabled:hover:bg-accent not-disabled:hover:text-foreground',
        destructive:
          'border-danger bg-danger text-primary-foreground dark:text-background not-disabled:hover:bg-danger/90',
        'destructive-outline':
          'border border-danger/40 text-danger not-disabled:hover:bg-danger-soft',
        link: 'border-transparent bg-transparent px-0 text-foreground underline underline-offset-[3px]',
      },
      size: {
        default: 'h-9 px-3',
        sm: 'h-8 px-2.5 text-xs',
        xs: 'h-7 px-2 text-xs',
        icon: 'h-8 w-8',
        iconXs: 'h-7 w-7',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  /** React 19 的函数组件不会自动接收 ref，树滚动和表单聚焦要显式声明 */
  ref?: React.Ref<HTMLButtonElement>;
}

export function Button({ className, variant, size, asChild = false, ...props }: ButtonProps) {
  const Comp = asChild ? Slot : 'button';
  return <Comp className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}
