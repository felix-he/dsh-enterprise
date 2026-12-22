/**
 * @file 装配包列表卡
 * @desc 原型 artifacts.html「装配包列表」：工具栏（搜索版本 / 桌面版本、状态 chips、装配包下拉，全部前端过滤）
 *   + 表格（装配包 / 版本 / 适配桌面 / 状态 / 登记时间 / 操作）。顺序沿用 server 的登记时间倒序；
 *   撤回行 muted：「查看」+「删除」；已登记行「撤回」。已撤回须先撤回再删（两步）。artifacts 须为稳定引用
 * @author TraeCode
 */
import { useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { PackageIcon } from 'lucide-react';

import { DataTable } from '@/components/common/DataTable';
import {
  ALL_OPTION,
  DataToolbar,
  ToolbarChips,
  ToolbarSelect,
} from '@/components/common/DataToolbar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { Artifact, ArtifactStatus } from '@/contracts/artifacts';
import type { RemoteStatus } from '@/hooks/useRemoteData';
import { useTableQuery } from '@/hooks/useTableQuery';
import { formatActivityTime } from '@/lib/format';
import { ARTIFACT_STATUS } from '@/lib/status';

export interface ArtifactListCardProps {
  artifacts: Artifact[];
  status: RemoteStatus;
  refreshing: boolean;
  onRefresh: () => void;
  onView: (artifact: Artifact) => void;
  onWithdraw: (artifact: Artifact) => void;
  onDelete: (artifact: Artifact) => void;
}

function useColumns(
  onView: ArtifactListCardProps['onView'],
  onWithdraw: ArtifactListCardProps['onWithdraw'],
  onDelete: ArtifactListCardProps['onDelete'],
) {
  return useMemo<ColumnDef<Artifact>[]>(
    () => [
      {
        id: 'artifactId',
        header: '装配包',
        accessorFn: (row) => row.artifactId,
        filterFn: 'equals',
        meta: { identifier: true },
        cell: ({ row }) => <span className="font-mono text-xs">{row.original.artifactId}</span>,
      },
      {
        id: 'version',
        header: '版本',
        accessorFn: (row) => row.version,
        cell: ({ row }) => <span className="font-mono text-xs">{row.original.version}</span>,
      },
      {
        id: 'desktopVersion',
        header: '适配桌面',
        accessorFn: (row) => row.desktopVersion ?? '',
        cell: ({ row }) =>
          row.original.desktopVersion ? (
            <Badge>{row.original.desktopVersion}</Badge>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        id: 'manifestSha256',
        header: '清单摘要',
        accessorFn: (row) => row.manifestSha256,
        cell: ({ row }) => (
          <span className="font-mono text-xs break-all">{row.original.manifestSha256}</span>
        ),
      },
      {
        id: 'status',
        header: '状态',
        accessorFn: (row) => row.status,
        filterFn: 'equals',
        cell: ({ row }) => {
          const word = ARTIFACT_STATUS[row.original.status];
          return <Badge variant={word.tone}>{word.label}</Badge>;
        },
      },
      {
        id: 'createdAt',
        header: '登记时间',
        accessorFn: (row) => row.createdAt,
        cell: ({ row }) => (
          <span className="font-mono text-xs">{formatActivityTime(row.original.createdAt)}</span>
        ),
      },
      {
        id: 'actions',
        header: '操作',
        cell: ({ row }) => (
          <div className="flex justify-end gap-1.5">
            <Button variant="outline" size="xs" onClick={() => onView(row.original)}>
              查看
            </Button>
            {row.original.status === 'registered' ? (
              <Button
                variant="destructive-outline"
                size="xs"
                onClick={() => onWithdraw(row.original)}
              >
                撤回
              </Button>
            ) : (
              <Button
                variant="destructive-outline"
                size="xs"
                onClick={() => onDelete(row.original)}
              >
                删除
              </Button>
            )}
          </div>
        ),
      },
    ],
    [onView, onWithdraw, onDelete],
  );
}

export function ArtifactListCard({
  artifacts,
  status,
  refreshing,
  onRefresh,
  onView,
  onWithdraw,
  onDelete,
}: ArtifactListCardProps) {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>(ALL_OPTION);
  const [idFilter, setIdFilter] = useState<string>(ALL_OPTION);
  const columns = useColumns(onView, onWithdraw, onDelete);

  const { table, pager, filtered, rowCount } = useTableQuery({
    data: artifacts,
    columns,
    getRowId: (row) => `${row.artifactId}@${row.version}`,
    paging: { kind: 'all' },
    filters: {
      status: statusFilter === ALL_OPTION ? undefined : statusFilter,
      artifactId: idFilter === ALL_OPTION ? undefined : idFilter,
    },
    search: { query, text: (row) => `${row.version} ${row.desktopVersion ?? ''}` },
  });

  const counts = useMemo(() => {
    const byStatus: Record<ArtifactStatus, number> = { registered: 0, withdrawn: 0 };
    const ids = new Set<string>();
    const desktops = new Set<string>();
    for (const item of artifacts) {
      byStatus[item.status] += 1;
      ids.add(item.artifactId);
      if (item.status === 'registered' && item.desktopVersion) desktops.add(item.desktopVersion);
    }
    return { byStatus, ids: [...ids].sort(), desktops: desktops.size };
  }, [artifacts]);

  const ready = status === 'ready';

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>装配包列表</h2>
        </CardTitle>
        <CardDescription>按登记时间倒序；撤回版本不参与发布，可在此删除登记与落盘</CardDescription>
        {ready && artifacts.length > 0 ? (
          <CardAction>
            <Badge>{`共 ${artifacts.length} 条`}</Badge>
          </CardAction>
        ) : null}
      </CardHeader>
      <DataToolbar
        search={{ value: query, onChange: setQuery, placeholder: '搜索版本或桌面版本' }}
        chips={
          <ToolbarChips
            label="按状态筛选"
            value={statusFilter}
            onChange={setStatusFilter}
            options={[
              { value: ALL_OPTION, label: '全部', count: artifacts.length },
              {
                value: 'registered',
                label: ARTIFACT_STATUS.registered.label,
                count: counts.byStatus.registered,
              },
              {
                value: 'withdrawn',
                label: ARTIFACT_STATUS.withdrawn.label,
                count: counts.byStatus.withdrawn,
              },
            ]}
          />
        }
        filters={
          <ToolbarSelect
            label="按装配包筛选"
            allLabel="全部装配包"
            value={idFilter}
            onChange={setIdFilter}
            options={counts.ids.map((id) => ({ value: id, label: id }))}
          />
        }
        count={ready ? rowCount : undefined}
        countNote="前端过滤"
        onRefresh={onRefresh}
        refreshing={refreshing}
      />
      <DataTable
        table={table}
        caption="装配包列表：已登记与已撤回的装配包版本"
        status={status}
        refreshing={refreshing}
        onRetry={onRefresh}
        empty={{
          icon: PackageIcon,
          title: '还没有登记装配包',
          desc: '在页头上传开发机打出的装配包。',
          filteredTitle: '没有匹配的装配包',
          filteredDesc: '调整装配包或状态筛选后再试。',
        }}
        filtered={filtered}
        rowState={(row) => (row.status === 'withdrawn' ? { tone: 'muted' } : undefined)}
        pager={pager}
        summary={
          ready && artifacts.length > 0
            ? `已登记 ${counts.byStatus.registered} 个版本，覆盖 ${counts.desktops} 个桌面版本；撤回不影响已下发终端`
            : undefined
        }
        note={ready && artifacts.length > 0 ? '按登记时间倒序' : undefined}
        hint={
          artifacts.length > 0
            ? '已登记版本须先撤回；已撤回版本可删除登记记录与落盘文件，删除后不可恢复。'
            : undefined
        }
      />
    </Card>
  );
}
