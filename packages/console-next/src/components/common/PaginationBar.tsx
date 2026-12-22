/**
 * @file 分页条
 * @desc 研发标准 §6.2 / §6.1：由 Button（outline / iconXs）+ 原生文本组合，不用 shadcn Pagination 的
 *       <a> 形态。前端分页与服务端分页同形（差别只在数据来源）。形态照原型 assets/app.css 的
 *       .pager / .pager-btn / .pager-info（按钮 28×28、图标 14px、文案「第 X / Y 页 · 共 N 条」）
 * @author TraeCode
 */
import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';

export interface PaginationBarProps {
  /** 当前页（1 起） */
  page: number;
  /** 总页数 */
  pageCount: number;
  /** 总条数；有值时文案为「第 X / Y 页 · 共 N 条」，缺省退化为「第 X / Y 页」 */
  total?: number;
  /** 对已加载的最近 N 条做前端分页（§7.4）：文案为「第 X / Y 页（本地）」 */
  local?: boolean;
  onPageChange: (page: number) => void;
  /** 翻页请求进行中：容器 aria-busy */
  busy?: boolean;
}

export function PaginationBar({
  page,
  pageCount,
  total,
  local,
  onPageChange,
  busy,
}: PaginationBarProps) {
  const info = local
    ? `第 ${page} / ${pageCount} 页（本地）`
    : total !== undefined
      ? `第 ${page} / ${pageCount} 页 · 共 ${total} 条`
      : `第 ${page} / ${pageCount} 页`;

  return (
    <div className="flex items-center gap-1" aria-busy={busy || undefined}>
      <span className="mr-1 text-xs text-muted-foreground">{info}</span>
      <Button
        variant="outline"
        size="iconXs"
        aria-label="上一页"
        disabled={page <= 1}
        onClick={() => onPageChange(page - 1)}
      >
        <ChevronLeftIcon size={14} />
      </Button>
      <Button
        variant="outline"
        size="iconXs"
        aria-label="下一页"
        disabled={page >= pageCount}
        onClick={() => onPageChange(page + 1)}
      >
        <ChevronRightIcon size={14} />
      </Button>
    </div>
  );
}
