/**
 * @file 表格卡
 * @desc 研发标准 §7 / §5.5：列表的唯一渲染入口，由 Table + Skeleton + EmptyState + StatePanel +
 *   PaginationBar 组合；不发请求，表格状态来自 useTableQuery、加载态来自 useRemoteData。
 *   - 表头：视觉隐藏 caption、th scope="col"；可排序列由本组件统一包装排序按钮并写 aria-sort。
 *   - 操作列（列 id = actions）：sticky right-0，左侧 1px 分隔线；hover 用叠加层同步 bg-muted/40，
 *     固定列保持不透明，横向滚动时不露出下方内容。
 *   - 密集模式：可见列 ≥ 10 或容器宽 < 1040px，写 data-density="dense" 交给 Table 原语。
 *   - 弹性列（meta.fill）：w-full + max-w-0 吸收剩余宽度并单行截断，表格不因长文本横向溢出。
 *     meta.wrap 与 fill 合用时不截断，格内换行，行高随内容增长。
 *   - 行状态：muted 弱化文字；danger 底色 bg-danger-soft，首列前加 StatusDot。
 *   - 四态：首载 5 行骨架；刷新保留旧数据并 aria-busy；空分「接口无数据」与「筛选无结果」两种文案；
 *     失败用 StatePanel 固定文案，403 用 PageForbiddenPanel。
 * @author TraeCode
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  flexRender,
  type ColumnDef,
  type Header,
  type Table as TanTable,
} from '@tanstack/react-table';
import {
  ArrowDownIcon,
  ArrowUpDownIcon,
  ArrowUpIcon,
  SearchXIcon,
  type LucideIcon,
} from 'lucide-react';

import { EmptyState } from '@/components/common/EmptyState';
import { PaginationBar } from '@/components/common/PaginationBar';
import { PageForbiddenPanel, StatePanel } from '@/components/common/StatePanel';
import { StatusDot } from '@/components/common/StatusDot';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { CardFooter } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { RemoteStatus } from '@/hooks/useRemoteData';
import type { TablePager } from '@/hooks/useTableQuery';
import { cn } from '@/lib/utils';

export type RowState = { tone: 'muted' } | { tone: 'danger'; label: string };

export interface DataTableProps<Row> {
  table: TanTable<Row>;
  /** 视觉隐藏的表格说明：描述数据范围 */
  caption: string;
  status: RemoteStatus;
  refreshing?: boolean;
  onRetry: () => void;
  /**
   * 接口返回 0 条时的空态。title/desc 用 §12.4「还没有{对象}」；
   * 筛选无结果用原型「没有匹配的{对象}」（filteredTitle/filteredDesc）
   */
  empty: {
    title: string;
    desc: string;
    icon?: LucideIcon;
    filteredTitle?: string;
    filteredDesc?: string;
  };
  /** 存在生效中的筛选 / 搜索（决定空态文案） */
  filtered?: boolean;
  rowState?: (row: Row) => RowState | undefined;
  pager?: TablePager;
  /** 卡脚左侧说明；与分页条同时缺省则不渲染卡脚 */
  summary?: ReactNode;
  /** 卡脚右侧附注（如排序口径），分页条可见时排在其前 */
  note?: ReactNode;
  /** 表格与卡脚之间的说明（如能力边界），仅 ready 态渲染 */
  hint?: ReactNode;
}

const DENSE_COLUMNS = 10;
const DENSE_WIDTH = 1040;

function useDense(columnCount: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setNarrow(entry.contentRect.width < DENSE_WIDTH);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return { ref, dense: narrow || columnCount >= DENSE_COLUMNS };
}

function SortableHeader<Row>({ header }: { header: Header<Row, unknown> }) {
  const label = flexRender(header.column.columnDef.header, header.getContext());
  if (!header.column.getCanSort()) return <>{label}</>;
  const sorted = header.column.getIsSorted();
  const Icon = sorted === 'asc' ? ArrowUpIcon : sorted === 'desc' ? ArrowDownIcon : ArrowUpDownIcon;
  return (
    <button
      type="button"
      className="inline-flex items-center gap-1 hover:text-foreground"
      onClick={header.column.getToggleSortingHandler()}
    >
      {label}
      <Icon size={12} aria-hidden="true" />
    </button>
  );
}

function ariaSort(sorted: false | 'asc' | 'desc') {
  if (sorted === 'asc') return 'ascending';
  if (sorted === 'desc') return 'descending';
  return 'none';
}

/**
 * 行选择列（§7.5）：表头全选的半选态由 getIsSomeRowsSelected 驱动。
 * 不可选行由 canSelect 返回原因，复选框禁用并带 title。
 */
export function selectionColumn<Row>(
  label: (row: Row) => string,
  canSelect?: (row: Row) => string | null,
): ColumnDef<Row> {
  return {
    id: 'select',
    header: ({ table }) => (
      <Checkbox
        aria-label="全选"
        checked={
          table.getIsAllRowsSelected()
            ? true
            : table.getIsSomeRowsSelected()
              ? 'indeterminate'
              : false
        }
        onCheckedChange={(value) => table.toggleAllRowsSelected(value === true)}
      />
    ),
    cell: ({ row }) => {
      const reason = canSelect?.(row.original) ?? null;
      return (
        <Checkbox
          aria-label={`选择${label(row.original)}`}
          checked={row.getIsSelected()}
          disabled={reason !== null}
          title={reason ?? undefined}
          onCheckedChange={(value) => row.toggleSelected(value === true)}
          onClick={(event) => event.stopPropagation()}
        />
      );
    },
  };
}

const STICKY_CELL =
  'sticky right-0 z-[1] bg-card text-right after:pointer-events-none after:absolute after:inset-y-0 after:left-0 after:w-px after:bg-border';
const STICKY_HOVER =
  'before:pointer-events-none before:absolute before:inset-0 before:-z-10 before:bg-muted/40 before:opacity-0 group-hover/row:before:opacity-100';

export function DataTable<Row>({
  table,
  caption,
  status,
  refreshing,
  onRetry,
  empty,
  filtered,
  rowState,
  pager,
  summary,
  note,
  hint,
}: DataTableProps<Row>) {
  const columnCount = table.getVisibleLeafColumns().length;
  const { ref, dense } = useDense(columnCount);
  const rows = table.getRowModel().rows;

  let body: ReactNode;
  if (status === 'loading') {
    body = (
      <div className="flex flex-col gap-3 p-4" aria-busy="true">
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} className="h-10" />
        ))}
      </div>
    );
  } else if (status === 'error') {
    body = (
      <StatePanel
        tone="danger"
        title="加载失败"
        desc="列表数据没有返回，请重试；持续出现请提供请求时间。"
        actions={
          <Button variant="outline" size="sm" onClick={onRetry}>
            重试
          </Button>
        }
      />
    );
  } else if (status === 'forbidden') {
    body = <PageForbiddenPanel />;
  } else if (rows.length === 0) {
    body = filtered ? (
      <EmptyState
        icon={SearchXIcon}
        title={empty.filteredTitle ?? '没有匹配的记录'}
        desc={empty.filteredDesc ?? '当前筛选条件下没有记录，调整筛选或清空搜索后再看。'}
      />
    ) : (
      <EmptyState icon={empty.icon} title={empty.title} desc={empty.desc} />
    );
  } else {
    body = (
      <Table data-density={dense ? 'dense' : undefined}>
        <TableCaption className="sr-only">{caption}</TableCaption>
        <TableHeader>
          {table.getHeaderGroups().map((group) => (
            <TableRow key={group.id} className="hover:bg-transparent">
              {group.headers.map((header) => {
                const meta = header.column.columnDef.meta;
                const sticky = header.column.id === 'actions';
                return (
                  <TableHead
                    key={header.id}
                    scope="col"
                    aria-sort={
                      header.column.getCanSort() ? ariaSort(header.column.getIsSorted()) : undefined
                    }
                    className={cn(
                      meta?.numeric && 'text-right',
                      meta?.fill && 'w-full',
                      sticky && cn(STICKY_CELL, 'z-[2]'),
                    )}
                  >
                    {header.isPlaceholder ? null : <SortableHeader header={header} />}
                  </TableHead>
                );
              })}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {rows.map((row) => {
            const state = rowState?.(row.original);
            const selected = row.getIsSelected();
            return (
              <TableRow
                key={row.id}
                data-state={selected ? 'selected' : undefined}
                className={cn(
                  'group/row',
                  state?.tone === 'muted' && 'text-muted-foreground',
                  state?.tone === 'danger' && 'bg-danger-soft hover:bg-danger-soft',
                )}
              >
                {row.getVisibleCells().map((cell, index) => {
                  const meta = cell.column.columnDef.meta;
                  const sticky = cell.column.id === 'actions';
                  const content = flexRender(cell.column.columnDef.cell, cell.getContext());
                  return (
                    <TableCell
                      key={cell.id}
                      className={cn(
                        meta?.numeric && 'text-right tabular-nums',
                        meta?.fill && 'w-full max-w-0',
                        meta?.fill && !meta.wrap && 'truncate',
                        meta?.wrap && 'h-auto align-top py-2 whitespace-normal',
                        sticky && STICKY_CELL,
                        sticky &&
                          (state?.tone === 'danger'
                            ? 'bg-danger-soft'
                            : selected
                              ? 'bg-secondary'
                              : STICKY_HOVER),
                      )}
                    >
                      {index === 0 && state?.tone === 'danger' ? (
                        <span className="mr-2 inline-flex align-middle">
                          <StatusDot tone="danger">{state.label}</StatusDot>
                        </span>
                      ) : null}
                      {meta?.identifier ? (
                        <span
                          className={cn(
                            'inline-block truncate align-bottom',
                            dense ? 'max-w-[120px]' : 'max-w-[190px]',
                          )}
                        >
                          {content}
                        </span>
                      ) : sticky ? (
                        <div className="flex items-center justify-end gap-1">{content}</div>
                      ) : (
                        content
                      )}
                    </TableCell>
                  );
                })}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    );
  }

  const showPager = status === 'ready' && pager?.visible;
  const showFooter =
    status === 'ready' && (summary !== undefined || showPager || note !== undefined);

  return (
    <>
      <div ref={ref} aria-busy={refreshing || undefined}>
        {body}
      </div>
      {status === 'ready' && hint ? (
        <p className="px-4 pt-1 pb-3 text-xs text-muted-foreground">{hint}</p>
      ) : null}
      {showFooter ? (
        <CardFooter>
          <span>{summary}</span>
          <div className="flex items-center gap-3">
            {note ? <span>{note}</span> : null}
            {showPager && pager ? (
              <PaginationBar
                page={pager.page}
                pageCount={pager.pageCount}
                total={pager.local ? undefined : pager.total}
                local={pager.local}
                busy={refreshing}
                onPageChange={pager.onPageChange}
              />
            ) : null}
          </div>
        </CardFooter>
      ) : null}
    </>
  );
}
