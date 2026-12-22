/**
 * @file 云 home 账号列表
 * @desc 合并账号与 home 登记；行内开通、停用、拉起与更多菜单中的配置同步、插件管理。
 * @author TraeCode
 */
import { useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { BlocksIcon, EllipsisIcon, WrenchIcon } from 'lucide-react';

import { DataTable } from '@/components/common/DataTable';
import { ALL_OPTION, DataToolbar, ToolbarChips } from '@/components/common/DataToolbar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { RemoteStatus } from '@/hooks/useRemoteData';
import { useTableQuery } from '@/hooks/useTableQuery';
import {
  CLOUD_HOME_UNPROVISIONED,
  cloudHomeProcessStatusWord,
  type CloudHomeAccountRow,
} from '@/lib/cloud-homes-view';
import { cloudHomeStartFailureMessage } from '@/lib/cloud-home-start-failure';

export function CloudHomesListCard({
  rows,
  approved,
  status,
  refreshing,
  onRefresh,
  onProvision,
  onStop,
  onStart,
  onMaterialize,
  onPlugins,
  onOpen,
}: {
  rows: CloudHomeAccountRow[];
  approved: string | null;
  status: RemoteStatus;
  refreshing: boolean;
  onRefresh: () => void;
  onProvision: (username: string) => void;
  onStop: (username: string) => void;
  onStart: (username: string) => void;
  onMaterialize: (username: string) => void;
  onPlugins: (username: string) => void;
  onOpen: (username: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState(ALL_OPTION);
  const ready = status === 'ready';

  const filteredRows = useMemo(() => {
    let list = rows;
    if (statusFilter !== ALL_OPTION) {
      list = list.filter((row) => {
        if (statusFilter === 'unprovisioned') return row.home === null;
        return row.home?.status === statusFilter;
      });
    }
    const q = query.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (r) =>
          r.username.toLowerCase().includes(q) ||
          (r.displayName?.toLowerCase().includes(q) ?? false),
      );
    }
    return list;
  }, [rows, query, statusFilter]);

  const columns = useMemo<ColumnDef<CloudHomeAccountRow>[]>(
    () => [
      {
        id: 'username',
        header: '账号',
        accessorFn: (row) => row.username,
        cell: ({ row }) => (
          <div className="flex flex-col gap-0.5">
            <span className="font-medium">{row.original.username}</span>
            {row.original.displayName ? (
              <span className="text-xs text-muted-foreground">{row.original.displayName}</span>
            ) : null}
          </div>
        ),
      },
      {
        id: 'status',
        header: '进程',
        accessorFn: (row) => row.home?.status ?? 'unprovisioned',
        cell: ({ row }) => {
          const home = row.original.home;
          const word = home ? cloudHomeProcessStatusWord(home) : CLOUD_HOME_UNPROVISIONED;
          const reason =
            home?.status === 'start-failed' && home.startFailure
              ? cloudHomeStartFailureMessage(home.startFailure)
              : null;
          return (
            <div className="flex flex-col gap-0.5">
              <Badge variant={word.tone}>{word.label}</Badge>
              {reason ? <span className="text-xs text-muted-foreground">{reason}</span> : null}
            </div>
          );
        },
      },
      {
        id: 'runningVersion',
        header: '运行版本',
        accessorFn: (row) => row.home?.runningVersion ?? '',
        cell: ({ row }) => (
          <span className="font-mono text-xs">{row.original.home?.runningVersion ?? '—'}</span>
        ),
      },
      {
        id: 'approved',
        header: '目标版本',
        accessorFn: () => approved ?? '',
        cell: () => <span className="font-mono text-xs">{approved ?? '—'}</span>,
      },
      {
        id: 'actions',
        header: '操作',
        cell: ({ row }) => {
          const { username, home } = row.original;
          const openDisabled = !home || home.status !== 'running' || home.entryReady !== true;
          const openTitle = !home
            ? '未开通'
            : home.status !== 'running'
              ? '未在跑'
              : home.entryReady !== true
                ? '正在安装插件并等待 Web 就绪'
                : undefined;
          return (
            <div className="flex flex-nowrap items-center justify-end gap-1">
              <Button
                variant="outline"
                size="xs"
                disabled={openDisabled}
                title={openTitle}
                onClick={() => onOpen(username)}
              >
                打开
              </Button>
              {!home ? (
                <Button variant="outline" size="xs" onClick={() => onProvision(username)}>
                  开通
                </Button>
              ) : null}
              {home?.status === 'running' ? (
                <Button variant="outline" size="xs" onClick={() => onStop(username)}>
                  停用
                </Button>
              ) : null}
              {home && (home.status === 'stopped' || home.status === 'start-failed') ? (
                <Button variant="outline" size="xs" onClick={() => onStart(username)}>
                  拉起
                </Button>
              ) : null}
              {home ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="iconXs" aria-label="更多操作">
                      <EllipsisIcon size={14} />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => onMaterialize(username)}>
                      <WrenchIcon />
                      同步配置
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => onPlugins(username)}>
                      <BlocksIcon />
                      插件
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </div>
          );
        },
      },
    ],
    [approved, onMaterialize, onOpen, onPlugins, onProvision, onStart, onStop],
  );

  const { table, pager, filtered } = useTableQuery({
    data: filteredRows,
    columns,
    getRowId: (row) => row.username,
    paging: { kind: 'all' },
  });

  const statusOptions = [
    { value: ALL_OPTION, label: '全部', count: ready ? rows.length : undefined },
    {
      value: 'running',
      label: '在跑',
      count: ready ? rows.filter((r) => r.home?.status === 'running').length : undefined,
    },
    {
      value: 'stopped',
      label: '已停',
      count: ready ? rows.filter((r) => r.home?.status === 'stopped').length : undefined,
    },
    {
      value: 'start-failed',
      label: '拉起失败',
      count: ready ? rows.filter((r) => r.home?.status === 'start-failed').length : undefined,
    },
    {
      value: 'unprovisioned',
      label: '未开通',
      count: ready ? rows.filter((r) => !r.home).length : undefined,
    },
  ];

  return (
    <Card>
      <DataToolbar
        search={{ value: query, onChange: setQuery, placeholder: '搜索账号' }}
        chips={
          <ToolbarChips
            label="按进程筛选"
            value={statusFilter}
            onChange={setStatusFilter}
            options={statusOptions}
          />
        }
        onRefresh={onRefresh}
        refreshing={refreshing}
      />
      <DataTable
        table={table}
        caption="云 home 账号"
        status={status}
        refreshing={refreshing}
        onRetry={onRefresh}
        filtered={filtered}
        pager={pager}
        empty={{
          title: statusFilter !== ALL_OPTION || query ? '没有匹配的账号' : '暂无账号',
          desc:
            statusFilter !== ALL_OPTION || query
              ? '调整筛选或搜索后重试。'
              : '先在「账号与权限」创建账号。',
        }}
      />
    </Card>
  );
}
