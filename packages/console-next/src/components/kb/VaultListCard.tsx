/**
 * @file 知识库列表
 * @desc 原型 kb.html「知识库」Tab。未装载（indexedAt 为空）显示「装载」，已装载显示「授权」。
 *   授权人数来自逐库 grants 查询；查不到的库显示「—」
 * @author TraeCode
 */
import { useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { DatabaseIcon } from 'lucide-react';

import { DataTable } from '@/components/common/DataTable';
import { ALL_OPTION, DataToolbar, ToolbarChips } from '@/components/common/DataToolbar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { type KbVault } from '@/contracts/kb';
import type { RemoteStatus } from '@/hooks/useRemoteData';
import { useTableQuery } from '@/hooks/useTableQuery';
import { formatActivityTime, formatCount } from '@/lib/format';

export interface VaultRow extends KbVault {
  loaded: boolean;
  grantCount: number | null;
}

export interface VaultListCardProps {
  rows: VaultRow[];
  status: RemoteStatus;
  refreshing: boolean;
  onRetry: () => void;
  onUpload: (vault: KbVault | null) => void;
  onGrant: (vault: KbVault) => void;
  onView: (row: VaultRow) => void;
  onMaintain?: (row: VaultRow) => void;
}

function useColumns(
  onUpload: VaultListCardProps['onUpload'],
  onGrant: VaultListCardProps['onGrant'],
  onView: VaultListCardProps['onView'],
  onMaintain: VaultListCardProps['onMaintain'],
) {
  return useMemo<ColumnDef<VaultRow>[]>(
    () => [
      {
        id: 'name',
        header: '知识库',
        cell: ({ row }) => (
          <span className="flex min-w-0 flex-col">
            <span className="truncate">{row.original.displayName}</span>
            <span className="truncate font-mono text-xs text-muted-foreground">
              {row.original.vaultId}
            </span>
          </span>
        ),
      },
      {
        id: 'docs',
        header: '文档',
        meta: { numeric: true },
        cell: ({ row }) => formatCount(row.original.docCount),
      },
      {
        id: 'assets',
        header: '资产',
        meta: { numeric: true },
        cell: ({ row }) => formatCount(row.original.assetCount),
      },
      {
        id: 'indexedAt',
        header: '索引时间',
        cell: ({ row }) => (
          <span className="font-mono text-xs">{formatActivityTime(row.original.indexedAt)}</span>
        ),
      },
      {
        id: 'grants',
        header: '授权',
        meta: { numeric: true },
        cell: ({ row }) =>
          row.original.grantCount === null ? (
            <span className="text-muted-foreground">—</span>
          ) : (
            `${formatCount(row.original.grantCount)} 人`
          ),
      },
      {
        id: 'loaded',
        header: '状态',
        accessorFn: (row) => (row.loaded ? 'indexed' : 'empty'),
        filterFn: 'equals',
        cell: ({ row }) =>
          row.original.loaded ? (
            <Badge variant="ok">已装载</Badge>
          ) : (
            <Badge variant="warn">未装载</Badge>
          ),
      },
      {
        id: 'actions',
        header: '操作',
        cell: ({ row }) => (
          <>
            {row.original.loaded ? (
              <>
                {onMaintain ? (
                  <Button size="xs" variant="outline" onClick={() => onMaintain(row.original)}>
                    维护
                  </Button>
                ) : null}
                <Button size="xs" onClick={() => onGrant(row.original)}>
                  授权
                </Button>
              </>
            ) : (
              <Button size="xs" onClick={() => onUpload(row.original)}>
                装载
              </Button>
            )}
            <Button size="xs" variant="ghost" onClick={() => onView(row.original)}>
              详情
            </Button>
          </>
        ),
      },
    ],
    [onGrant, onUpload, onView, onMaintain],
  );
}

export function VaultListCard({
  rows,
  status,
  refreshing,
  onRetry,
  onUpload,
  onGrant,
  onView,
  onMaintain,
}: VaultListCardProps) {
  const [loaded, setLoaded] = useState(ALL_OPTION);
  const [query, setQuery] = useState('');
  const columns = useColumns(onUpload, onGrant, onView, onMaintain);
  const { table, pager, filtered, rowCount } = useTableQuery({
    data: rows,
    columns,
    getRowId: (row) => row.vaultId,
    paging: { kind: 'all' },
    filters: { loaded: loaded === ALL_OPTION ? undefined : loaded },
    search: { query, text: (row) => `${row.displayName} ${row.vaultId}` },
  });
  const indexed = rows.filter((row) => row.loaded).length;
  const docs = rows.reduce((sum, row) => sum + row.docCount, 0);
  const ready = status === 'ready';

  return (
    <>
      <DataToolbar
        search={{ value: query, onChange: setQuery, placeholder: '搜索库名或标识' }}
        chips={
          <ToolbarChips
            label="按装载状态筛选"
            value={loaded}
            onChange={setLoaded}
            options={[
              { value: ALL_OPTION, label: '全部', count: rows.length },
              { value: 'indexed', label: '已装载', count: indexed },
              { value: 'empty', label: '未装载', count: rows.length - indexed },
            ]}
          />
        }
        count={ready ? rowCount : undefined}
        countNote={loaded !== ALL_OPTION || query.trim() ? '前端过滤' : undefined}
        onRefresh={onRetry}
        refreshing={refreshing}
      />
      <DataTable
        table={table}
        caption="知识库：文档数、资产数、索引时间、授权人数与装载状态"
        status={status}
        refreshing={refreshing}
        onRetry={onRetry}
        filtered={filtered}
        empty={{
          icon: DatabaseIcon,
          title: '还没有知识库',
          desc: '装载一个 zip 后，知识库会显示在这里。',
          filteredTitle: '没有匹配的知识库',
          filteredDesc: '清空搜索或切换装载状态。',
        }}
        rowState={(row) => (row.loaded ? undefined : { tone: 'muted' })}
        pager={pager}
        summary={
          ready && rows.length > 0
            ? `${rows.length} 个库：${indexed} 个已装载、${rows.length - indexed} 个未装载；共 ${formatCount(docs)} 份文档`
            : undefined
        }
        note="授权是资源级白名单"
      />
    </>
  );
}
