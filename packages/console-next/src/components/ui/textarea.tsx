/**
 * @file 多行输入原语
 * @desc shadcn 生成；本仓库定制：字号 text-meta、最小高 76（§6.1 / §6.4），错误态描边 border-danger、聚焦光晕 ring-danger/20（§8.3、§11.1）
 * @author TraeCode
 */
import * as React from 'react';
import { cn } from '@/lib/utils';

function Textarea({ className, ...props }: React.ComponentProps<'textarea'>) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        'flex field-sizing-content min-h-[76px] w-full rounded-md border border-input bg-transparent px-3 py-2 text-meta shadow-xs transition-[color,box-shadow,border-color] outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-danger aria-invalid:focus-visible:border-danger aria-invalid:focus-visible:ring-danger/20 dark:bg-input/30',
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
