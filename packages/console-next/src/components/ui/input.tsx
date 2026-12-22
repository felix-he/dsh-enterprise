/**
 * @file 输入框原语
 * @desc shadcn 生成；本仓库定制：高度统一 h-8、字号 text-meta（§6.4 登记表），不用 shadcn 默认 h-10；
 *   表单内高度 h-9 由 FormItem 施加；错误态描边 border-danger，聚焦光晕 ring-danger/20（§8.3、§11.1）
 * @author TraeCode
 */
import * as React from 'react';

import { cn } from '@/lib/utils';

function Input({ className, type, ...props }: React.ComponentProps<'input'>) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        'h-8 w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-1 text-meta shadow-xs transition-[color,box-shadow,border-color] outline-none selection:bg-primary selection:text-primary-foreground file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30',
        'focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50',
        'aria-invalid:border-danger aria-invalid:focus-visible:border-danger aria-invalid:focus-visible:ring-danger/20',
        className,
      )}
      {...props}
    />
  );
}

export { Input };
