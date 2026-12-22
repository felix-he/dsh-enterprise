/**
 * @file 勾选清单
 * @desc 组成：Checkbox 行（§6.2 白名单，授权用）。形态照原型 .check-list / .check-row：外框圆角 md 描边，
 *   行 px-3 py-2.5 gap 10、行间分隔线、悬停 bg-muted/35；名称 14/20、说明 12/16 muted，右侧可放徽标。
 *   受控全量值（value 即提交的完整名单，全量替换语义）；整行为 label，点击任意处切换。
 *   作为 FormControl 的子元素时，id / aria-invalid / aria-describedby 落在根 group 上，错误态描边转 danger；
 *   列表随所在 Sheet 体滚动，不设内层滚动区
 * @author TraeCode
 */
import type { ComponentProps, ReactNode } from 'react';

import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';

export interface CheckListItem {
  id: string;
  title: ReactNode;
  meta?: ReactNode;
  /** 行尾附注（如状态 Badge） */
  aside?: ReactNode;
  disabled?: boolean;
}

export interface CheckListProps extends Omit<ComponentProps<'div'>, 'onChange' | 'children'> {
  items: CheckListItem[];
  value: string[];
  onChange: (value: string[]) => void;
  /** 清单用途，如「授权账号」 */
  'aria-label': string;
}

export function CheckList({ items, value, onChange, className, ...rest }: CheckListProps) {
  const selected = new Set(value);

  const toggle = (id: string, checked: boolean) => {
    const next = new Set(selected);
    if (checked) next.add(id);
    else next.delete(id);
    onChange(items.filter((item) => next.has(item.id)).map((item) => item.id));
  };

  return (
    <div
      role="group"
      className={cn('overflow-hidden rounded-md border aria-invalid:border-danger', className)}
      {...rest}
    >
      {items.map((item) => (
        <label
          key={item.id}
          className={cn(
            'flex items-center gap-2.5 border-b px-3 py-2.5 last:border-b-0',
            item.disabled ? 'cursor-not-allowed opacity-45' : 'cursor-pointer hover:bg-muted/35',
          )}
        >
          <Checkbox
            checked={selected.has(item.id)}
            disabled={item.disabled}
            onCheckedChange={(checked) => toggle(item.id, checked === true)}
          />
          <span className="min-w-0 flex-1">
            <span className="block text-sm [overflow-wrap:anywhere]">{item.title}</span>
            {item.meta ? (
              <span className="block text-xs text-muted-foreground">{item.meta}</span>
            ) : null}
          </span>
          {item.aside ? <span className="shrink-0">{item.aside}</span> : null}
        </label>
      ))}
    </div>
  );
}
