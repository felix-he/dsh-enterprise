/**
 * @file 批量操作条
 * @desc 组成：Button（动作插槽，§6.2 白名单）。形态照原型 .bulkbar：高 44、px-4、gap 8、下边框、bg-secondary、12/16；
 *   选中数 0 时整条不渲染（§7.5），可见计数沿用原型文案「已选 N 项」。选中数经常驻的视觉隐藏 live region
 *   播报「已选择 N 条」（§11.4）：live region 必须先于内容挂载才会播报，故不随条目一起卸载。
 *   行选择复选框由 DataTable 承担；批量动作的二次确认走 AlertDialog（§7.5），无接口时动作禁用并以
 *   CapabilityGap 标注（bulkActions=false），不逐条循环冒充批量
 * @author TraeCode
 */
import type { ReactNode } from 'react';

export interface BulkBarProps {
  /** 当前选中条数 */
  count: number;
  /** 批量动作（Button size="xs" / CapabilityGap） */
  children: ReactNode;
}

export function BulkBar({ count, children }: BulkBarProps) {
  return (
    <>
      <span role="status" aria-live="polite" className="sr-only">
        {count > 0 ? `已选择 ${count} 条` : ''}
      </span>
      {count > 0 ? (
        <div className="flex h-11 items-center gap-2 border-b bg-secondary px-4 text-xs">
          <span aria-hidden="true" className="font-medium">
            已选 <b className="tabular-nums">{count}</b> 项
          </span>
          {children}
        </div>
      ) : null}
    </>
  );
}
