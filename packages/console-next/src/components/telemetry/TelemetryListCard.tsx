/**
 * @file 遥测事件列表卡
 * @desc 原型 telemetry.html「事件列表」：工具栏（级别 chips、事件码 / 版本下拉、搜索事件码或摘要）
 *   + 表格（时间 / 级别 / 事件 / 版本 / 摘要 / 操作）。上报不含设备标识，原型的设备列不渲染（能力键 telemetryDevice）。
 *   接口只接受 limit，列表固定取最近 200 条。拉取口径写在页头，截断时页脚给出库内总数；
 *   本地分页每页 20，页码标注「（本地）」。views 须为稳定引用
 * @author TraeCode
 */
import { useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { ActivityIcon } from 'lucide-react';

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
import { TELEMETRY_LIMIT } from '@/contracts/telemetry';
import type { RemoteStatus } from '@/hooks/useRemoteData';
import { useTableQuery } from '@/hooks/useTableQuery';
import { formatCount, formatEventTime } from '@/lib/format';
import { TELEMETRY_LEVEL, type TelemetryLevel } from '@/lib/status';
import { UNKNOWN_VERSION, type TelemetrySummary, type TelemetryView } from '@/lib/telemetry';

export interface TelemetryListCardProps {
  views: TelemetryView[];
  summary: TelemetrySummary;
  /** 库内事件总数（server total），可能大于已拉取的条数 */
  storedTotal: number | null;
  status: RemoteStatus;
  refreshing: boolean;
  onRefresh: () => void;
  onView: (view: TelemetryView) => void;
}

const LEVELS: TelemetryLevel[] = ['info', 'warn', 'error'];

function useColumns(onView: TelemetryListCardProps['onView']) {
  return useMemo<ColumnDef<TelemetryView>[]>(
    () => [
      {
        id: 'at',
        header: '时间',
        accessorFn: (row) => row.at,
        cell: ({ row }) => (
          <span className="font-mono text-xs">{formatEventTime(row.original.at)}</span>
        ),
      },
      {
        id: 'level',
        header: '级别',
        accessorFn: (row) => row.level,
        filterFn: 'equals',
        cell: ({ row }) => {
          const word = TELEMETRY_LEVEL[row.original.level];
          return <Badge variant={word.tone}>{word.label}</Badge>;
        },
      },
      {
        id: 'code',
        header: '事件',
        accessorFn: (row) => row.code,
        filterFn: 'equals',
        meta: { identifier: true },
        cell: ({ row }) => <span className="font-mono text-xs">{row.original.code}</span>,
      },
      {
        id: 'version',
        header: '版本',
        accessorFn: (row) => row.version ?? UNKNOWN_VERSION,
        filterFn: 'equals',
        cell: ({ row }) => <span className="font-mono text-xs">{row.original.version ?? '—'}</span>,
      },
      {
        id: 'summary',
        header: '摘要',
        accessorFn: (row) => row.summary,
        meta: { fill: true },
        cell: ({ row }) =>
          row.original.summary ? (
            <span className="font-mono text-xs" title={row.original.summary}>
              {row.original.summary}
            </span>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        id: 'actions',
        header: '操作',
        cell: ({ row }) => (
          <Button variant="ghost" size="xs" onClick={() => onView(row.original)}>
            详情
          </Button>
        ),
      },
    ],
    [onView],
  );
}

export function TelemetryListCard({
  views,
  summary,
  storedTotal,
  status,
  refreshing,
  onRefresh,
  onView,
}: TelemetryListCardProps) {
  const [query, setQuery] = useState('');
  const [level, setLevel] = useState<string>(ALL_OPTION);
  const [code, setCode] = useState<string>(ALL_OPTION);
  const [version, setVersion] = useState<string>(ALL_OPTION);
  const columns = useColumns(onView);

  const { table, pager, filtered, rowCount } = useTableQuery({
    data: views,
    columns,
    getRowId: (row) => row.id,
    paging: { kind: 'recent' },
    filters: {
      level: level === ALL_OPTION ? undefined : level,
      code: code === ALL_OPTION ? undefined : code,
      version: version === ALL_OPTION ? undefined : version,
    },
    search: { query, text: (row) => `${row.code} ${row.summary}` },
  });

  const ready = status === 'ready';
  const hasRows = ready && views.length > 0;
  const truncated = storedTotal !== null && storedTotal > views.length;

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>事件列表</h2>
        </CardTitle>
        <CardDescription>按时间倒序；同一事件码在不同版本上的分布用于定位回归</CardDescription>
        {hasRows ? (
          <CardAction>
            <Badge>{`共 ${formatCount(views.length)} 条`}</Badge>
          </CardAction>
        ) : null}
      </CardHeader>
      <DataToolbar
        search={{ value: query, onChange: setQuery, placeholder: '搜索事件码或摘要' }}
        chips={
          <ToolbarChips
            label="按级别筛选"
            value={level}
            onChange={setLevel}
            options={[
              { value: ALL_OPTION, label: '全部', count: summary.total },
              ...LEVELS.map((item) => ({
                value: item,
                label: TELEMETRY_LEVEL[item].label,
                count: summary.levels[item],
              })),
            ]}
          />
        }
        filters={
          <>
            <ToolbarSelect
              label="按事件码筛选"
              allLabel="全部事件码"
              value={code}
              onChange={setCode}
              options={summary.byEvent.map((entry) => ({ value: entry.label, label: entry.label }))}
            />
            <ToolbarSelect
              label="按版本筛选"
              allLabel="全部版本"
              value={version}
              onChange={setVersion}
              options={summary.byVersion.map((entry) => ({
                value: entry.label,
                label: entry.label,
              }))}
            />
          </>
        }
        count={ready ? rowCount : undefined}
        onRefresh={onRefresh}
        refreshing={refreshing}
      />
      <DataTable
        table={table}
        caption={`遥测事件列表：最近 ${TELEMETRY_LIMIT} 条客户端上报`}
        status={status}
        refreshing={refreshing}
        onRetry={onRefresh}
        empty={{
          icon: ActivityIcon,
          title: '还没有遥测上报',
          desc: '桌面客户端开启遥测后，运行事件会出现在这里。',
          filteredTitle: '没有匹配的事件',
          filteredDesc: '调整级别、事件码或版本条件。',
        }}
        filtered={filtered}
        pager={pager}
        summary={
          hasRows
            ? [
                `${formatCount(summary.total)} 条事件 · ${summary.levels.error} 条错误 · ${summary.levels.warn} 条警告`,
                truncated ? `库内共 ${formatCount(storedTotal)} 条` : null,
              ]
                .filter(Boolean)
                .join('；')
            : undefined
        }
        note={hasRows ? '按时间倒序' : undefined}
      />
    </Card>
  );
}
