/**
 * @file 桌面版本列表
 * @desc 状态胶囊、搜索版本或 SHA；列与行内动作按状态机隐藏不满足的按钮。
 *   操作列只留主任务，次要动作在溢出菜单；详情从版本号进入。
 * @author TraeCode
 */
import { useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { CopyIcon, EllipsisIcon, MonitorIcon, RefreshCwIcon, Undo2Icon } from 'lucide-react';

import { DataTable } from '@/components/common/DataTable';
import { ALL_OPTION, DataToolbar, ToolbarChips } from '@/components/common/DataToolbar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardHeader, CardTitle } from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { DesktopPackage, DesktopPackageStatus } from '@/contracts/desktop';
import type { RemoteStatus } from '@/hooks/useRemoteData';
import { useTableQuery } from '@/hooks/useTableQuery';
import { formatActivityTime } from '@/lib/format';
import { copyDistributionLink } from '@/lib/copy-distribution';
import {
  canCopyDistribution,
  desktopDistributionVersionPath,
  packageSize,
  revisionLabel,
  rowActions,
  sourceLabel,
} from '@/lib/desktop-view';
import { DESKTOP_STATUS } from '@/lib/status';

const STATUS_ORDER: DesktopPackageStatus[] = ['published', 'pending', 'downloading', 'failed'];

export function DesktopListCard({
  packages,
  anchor,
  officialVersion,
  serverUrl,
  status,
  refreshing,
  refreshFailed,
  onRefresh,
  onPublish,
  onRollback,
  onRetry,
  onRepackage,
  onView,
}: {
  packages: DesktopPackage[];
  anchor: string | null;
  officialVersion: string | null;
  serverUrl: string | null;
  status: RemoteStatus;
  refreshing: boolean;
  refreshFailed: boolean;
  onRefresh: () => void;
  onPublish: (pkg: DesktopPackage) => void;
  onRollback: (pkg: DesktopPackage) => void;
  onRetry: (pkg: DesktopPackage) => void;
  onRepackage: (pkg: DesktopPackage) => void;
  onView: (pkg: DesktopPackage) => void;
}) {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState(ALL_OPTION);
  const ready = status === 'ready';

  const counts = useMemo(() => {
    const byStatus = { published: 0, pending: 0, downloading: 0, failed: 0 };
    for (const pkg of packages) byStatus[pkg.status] += 1;
    return byStatus;
  }, [packages]);

  const columns = useMemo<ColumnDef<DesktopPackage>[]>(
    () => [
      {
        id: 'version',
        header: '版本',
        accessorFn: (row) => row.version,
        cell: ({ row }) => (
          <Button
            variant="link"
            size="xs"
            className="h-auto px-0 font-mono text-xs"
            onClick={() => onView(row.original)}
          >
            {row.original.version}
          </Button>
        ),
      },
      {
        id: 'source',
        header: '来源',
        accessorFn: (row) => sourceLabel(row.source),
        cell: ({ row }) => <Badge>{sourceLabel(row.original.source)}</Badge>,
      },
      {
        id: 'status',
        header: '状态',
        accessorFn: (row) => row.status,
        filterFn: 'equals',
        cell: ({ row }) => {
          const word = DESKTOP_STATUS[row.original.status];
          return (
            <span className="inline-flex items-center gap-1">
              <Badge variant={word.tone}>{word.label}</Badge>
              {row.original.isCurrent ? <Badge>当前下发</Badge> : null}
            </span>
          );
        },
      },
      {
        id: 'revision',
        header: '修订',
        accessorFn: (row) => row.revision ?? -1,
        cell: ({ row }) => {
          const label = revisionLabel(row.original.revision);
          return label ? (
            <span className="font-mono text-xs">{label}</span>
          ) : (
            <span className="text-muted-foreground">—</span>
          );
        },
      },
      {
        id: 'size',
        header: '大小',
        accessorFn: (row) => row.enterpriseSize ?? row.exeSize,
        meta: { numeric: true },
        cell: ({ row }) => {
          const size = packageSize(row.original);
          return size ? (
            <span className="font-mono text-xs">{size}</span>
          ) : (
            <span className="text-muted-foreground">—</span>
          );
        },
      },
      {
        id: 'updatedAt',
        header: '更新时间',
        accessorFn: (row) => row.updatedAt,
        cell: ({ row }) => (
          <span className="font-mono text-xs">{formatActivityTime(row.original.updatedAt)}</span>
        ),
      },
      {
        id: 'actions',
        header: '操作',
        cell: ({ row }) => (
          <RowActions
            pkg={row.original}
            anchor={anchor}
            officialVersion={officialVersion}
            serverUrl={serverUrl}
            onPublish={onPublish}
            onRollback={onRollback}
            onRetry={onRetry}
            onRepackage={onRepackage}
          />
        ),
      },
    ],
    [anchor, officialVersion, serverUrl, onPublish, onRollback, onRetry, onRepackage, onView],
  );

  const { table, pager, filtered, rowCount } = useTableQuery({
    data: packages,
    columns,
    getRowId: (row) => row.id,
    paging: { kind: 'all' },
    filters: { status: statusFilter === ALL_OPTION ? undefined : statusFilter },
    search: {
      query,
      text: (row) =>
        `${row.version} ${sourceLabel(row.source)} ${row.exeSha512} ${row.enterpriseSha512 ?? ''} ${row.enterprisePath ?? ''}`,
    },
  });

  return (
    <Card aria-labelledby="listTitle">
      <CardHeader>
        <CardTitle id="listTitle">版本列表</CardTitle>
        {refreshFailed ? (
          <CardAction>
            <Badge variant="warn">刷新失败</Badge>
          </CardAction>
        ) : null}
      </CardHeader>
      <DataToolbar
        search={{ value: query, onChange: setQuery, placeholder: '搜索版本或 SHA' }}
        chips={
          <ToolbarChips
            label="按状态筛选"
            value={statusFilter}
            onChange={setStatusFilter}
            options={[
              { value: ALL_OPTION, label: '全部', count: packages.length },
              ...STATUS_ORDER.map((key) => ({
                value: key,
                label: DESKTOP_STATUS[key].label,
                count: counts[key],
              })),
            ]}
          />
        }
        count={ready ? rowCount : undefined}
        onRefresh={onRefresh}
        refreshing={refreshing}
      />
      <DataTable
        table={table}
        caption="桌面安装包版本：来源、状态、修订、大小与更新时间"
        status={status}
        refreshing={refreshing}
        onRetry={onRefresh}
        empty={{
          icon: MonitorIcon,
          title: '还没有桌面版本',
          desc: '纳入官方最新版，或手动上传历史版本。',
          filteredTitle: '没有匹配的版本',
          filteredDesc: '换一个状态条件或清空搜索关键词。',
        }}
        filtered={filtered}
        pager={pager}
      />
    </Card>
  );
}

function RowActions({
  pkg,
  anchor,
  officialVersion,
  serverUrl,
  onPublish,
  onRollback,
  onRetry,
  onRepackage,
}: {
  pkg: DesktopPackage;
  anchor: string | null;
  officialVersion: string | null;
  serverUrl: string | null;
  onPublish: (pkg: DesktopPackage) => void;
  onRollback: (pkg: DesktopPackage) => void;
  onRetry: (pkg: DesktopPackage) => void;
  onRepackage: (pkg: DesktopPackage) => void;
}) {
  const actions = rowActions(pkg, anchor, officialVersion);
  const showPublish = actions.includes('publish');
  const showRetry = actions.includes('retry');
  const showRollback = actions.includes('rollback');
  const showRepackage = actions.includes('repackage');
  const copyLink = canCopyDistribution(pkg);
  const showMenu = showRepackage || showRollback;

  return (
    <div className="flex justify-end gap-1.5">
      {showPublish ? (
        <Button variant="destructive-outline" size="xs" onClick={() => onPublish(pkg)}>
          发布
        </Button>
      ) : null}
      {showRetry ? (
        <Button variant="outline" size="xs" onClick={() => onRetry(pkg)}>
          重试
        </Button>
      ) : null}
      {copyLink ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="iconXs"
              aria-label="复制分发链接"
              onClick={() =>
                void copyDistributionLink(serverUrl, desktopDistributionVersionPath(pkg.version))
              }
            >
              <CopyIcon size={14} />
            </Button>
          </TooltipTrigger>
          <TooltipContent>复制分发链接</TooltipContent>
        </Tooltip>
      ) : null}
      {showMenu ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="iconXs" aria-label="更多操作">
              <EllipsisIcon size={14} />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {showRepackage ? (
              <DropdownMenuItem onSelect={() => onRepackage(pkg)}>
                <RefreshCwIcon />
                重新封装
              </DropdownMenuItem>
            ) : null}
            {showRollback ? (
              <>
                {showRepackage ? <DropdownMenuSeparator /> : null}
                <DropdownMenuItem variant="destructive" onSelect={() => onRollback(pkg)}>
                  <Undo2Icon />
                  回退
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  );
}
