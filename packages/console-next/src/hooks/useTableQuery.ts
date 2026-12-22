/**
 * @file 表格状态 Hook
 * @desc 研发标准 §7.1 / §7.4 的唯一 useReactTable 写法：排序、前端过滤（列等值筛选 + 全文搜索）与三种分页口径。
 *   all    = 接口返回全量数组：前端分页，过滤后行数超过 pageSize 才出分页条（默认 50）；
 *   recent = 接口只有 limit：取最近 N 条后前端分页，分页条恒显示并标「（本地）」（默认 20）；
 *   server = 接口带 limit/offset 与 total：manualPagination，页码由调用方持有（默认 20）。
 *   列默认不可排序，需排序的列在定义里显式 enableSorting: true；server 口径不做前端排序与过滤。
 *   前端分页的页码由本 hook 维护（关闭 TanStack autoResetPageIndex）：筛选 / 搜索 / 排序变化回到第 1 页，
 *   数据刷新保留页码、越界时收拢到末页。TanStack 的自动重置在渲染中排队异步 setState，
 *   页面经路由 transition 挂载前就会触发，更新落到未挂载组件上。
 * @author TraeCode
 */
import { useMemo, useState } from 'react';
import {
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type ColumnFiltersState,
  type PaginationState,
  type RowData,
  type RowSelectionState,
  type SortingState,
  type Table,
} from '@tanstack/react-table';

declare module '@tanstack/react-table' {
  // 泛型参数为 TanStack 声明合并要求的签名
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface ColumnMeta<TData extends RowData, TValue> {
    /** 可计算量：右对齐 + tabular-nums（§7.2） */
    numeric?: boolean;
    /** 长标识：截断，常规 190 / 密集 120（§7.2 / §7.3） */
    identifier?: boolean;
    /** 弹性长文本列（摘要、路径）：占满剩余宽度，超出单行截断；一张表至多一列 */
    fill?: boolean;
    /** 与 fill 合用：列宽仍受限，但行高随内容增长，格内换行而不是单行截断 */
    wrap?: boolean;
  }
}

export type TablePaging =
  | { kind: 'all' }
  | { kind: 'recent' }
  | { kind: 'server'; page: number; total: number; onPageChange: (page: number) => void };

export interface TablePager {
  page: number;
  pageCount: number;
  total: number;
  /** 前端对已加载数据分页（分页条标「（本地）」） */
  local: boolean;
  visible: boolean;
  onPageChange: (page: number) => void;
}

export interface UseTableQueryOptions<Row> {
  data: Row[];
  columns: ColumnDef<Row>[];
  getRowId: (row: Row) => string;
  paging: TablePaging;
  pageSize?: number;
  initialSorting?: SortingState;
  /** 列等值筛选：键为列 id，值为 undefined 表示不筛 */
  filters?: Record<string, string | undefined>;
  /** 全文搜索词与参与匹配的文本 */
  search?: { query: string; text: (row: Row) => string };
  /** 行是否可选；传入后启用行选择，返回 false 的行不参与全选（§7.5） */
  canSelect?: (row: Row) => boolean;
}

export interface TableQuery<Row> {
  table: Table<Row>;
  pager: TablePager;
  /** 存在生效中的前端筛选或搜索 */
  filtered: boolean;
  /** 过滤后的总行数（server 口径为接口 total） */
  rowCount: number;
  /** 当前筛选结果内的选中行；未启用行选择时为空 */
  selectedRows: Row[];
}

const DEFAULT_PAGE_SIZE = { all: 50, recent: 20, server: 20 } as const;

export function useTableQuery<Row>({
  data,
  columns,
  getRowId,
  paging,
  pageSize,
  initialSorting = [],
  filters,
  search,
  canSelect,
}: UseTableQueryOptions<Row>): TableQuery<Row> {
  const size = pageSize ?? DEFAULT_PAGE_SIZE[paging.kind];
  const server = paging.kind === 'server';
  const [sorting, setSorting] = useState<SortingState>(initialSorting);
  const [localPagination, setLocalPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: size,
  });
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const liveIds = new Set(data.map((row) => getRowId(row)));
  const selectionEntries = Object.entries(rowSelection).filter(([id]) => liveIds.has(id));
  const selection =
    selectionEntries.length === Object.keys(rowSelection).length
      ? rowSelection
      : Object.fromEntries(selectionEntries);
  if (selection !== rowSelection) setRowSelection(selection);

  // 调用方通常每次渲染传新的 filters 字面量：columnFilters 引用只随取值变化，过滤行模型才不会每次渲染重算
  const filterKey = JSON.stringify(
    Object.entries(filters ?? {}).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
  const columnFilters = useMemo<ColumnFiltersState>(
    () => (JSON.parse(filterKey) as [string, string][]).map(([id, value]) => ({ id, value })),
    [filterKey],
  );
  const query = search?.query.trim().toLowerCase() ?? '';
  const searchText = search?.text;

  const resetKey = JSON.stringify([filterKey, query, sorting]);
  const [appliedResetKey, setAppliedResetKey] = useState(resetKey);
  if (resetKey !== appliedResetKey) {
    setAppliedResetKey(resetKey);
    setLocalPagination((prev) => ({ ...prev, pageIndex: 0 }));
  }

  const pagination: PaginationState = server
    ? { pageIndex: paging.page - 1, pageSize: size }
    : localPagination;

  const table = useReactTable<Row>({
    data,
    columns,
    getRowId,
    defaultColumn: { enableSorting: false },
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: server ? undefined : getSortedRowModel(),
    getFilteredRowModel: server ? undefined : getFilteredRowModel(),
    getPaginationRowModel: server ? undefined : getPaginationRowModel(),
    state: { sorting, columnFilters, globalFilter: query, pagination, rowSelection: selection },
    onSortingChange: setSorting,
    onRowSelectionChange: setRowSelection,
    enableRowSelection: canSelect ? (row) => canSelect(row.original) : false,
    onPaginationChange: server ? undefined : setLocalPagination,
    autoResetPageIndex: false,
    globalFilterFn: (row) => !searchText || searchText(row.original).toLowerCase().includes(query),
    manualPagination: server,
    manualFiltering: server,
    manualSorting: server,
    rowCount: server ? paging.total : undefined,
  });

  const rowCount = server ? paging.total : table.getFilteredRowModel().rows.length;
  const pageCount = Math.max(1, Math.ceil(rowCount / size));
  if (!server && localPagination.pageIndex > pageCount - 1) {
    setLocalPagination((prev) => ({ ...prev, pageIndex: pageCount - 1 }));
  }
  const page = Math.min(pagination.pageIndex + 1, pageCount);

  const pager: TablePager = {
    page,
    pageCount,
    total: rowCount,
    local: paging.kind === 'recent',
    visible: paging.kind === 'all' ? rowCount > size : rowCount > 0,
    onPageChange: server
      ? paging.onPageChange
      : (next) => setLocalPagination((prev) => ({ ...prev, pageIndex: next - 1 })),
  };

  return {
    table,
    pager,
    filtered: columnFilters.length > 0 || query !== '',
    rowCount,
    selectedRows: canSelect
      ? table.getFilteredSelectedRowModel().rows.map((row) => row.original)
      : [],
  };
}
