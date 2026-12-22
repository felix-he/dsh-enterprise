/**
 * @file 待发布队列卡
 * @desc 原型 index.html「待发布队列」：专家与插件的 draft 版本，按提交时间倒序；列为类型 / 对象 / 版本 /
 *   提交者 / 提交时间 / 操作。审核发布在专家、插件与技能页单条进行，此处「审核」为跳转。
 *   提交者为空表示机器通道上报。items 须为稳定引用（表格据数据变化重置页码）
 * @author TraeCode
 */
import type { ColumnDef } from '@tanstack/react-table';
import { InboxIcon } from 'lucide-react';
import { Link } from 'react-router-dom';

import { DataTable } from '@/components/common/DataTable';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useTableQuery } from '@/hooks/useTableQuery';
import { formatActivityTime } from '@/lib/format';
import type { PendingItem, PendingKind } from '@/lib/governance';

const KIND_LABEL: Record<PendingKind, string> = { preset: '专家', plugin: '插件', skill: '技能' };
const KIND_PAGE: Record<PendingKind, string> = {
  preset: '/presets',
  plugin: '/extensions',
  skill: '/extensions',
};

const columns: ColumnDef<PendingItem>[] = [
  {
    id: 'kind',
    header: '类型',
    accessorFn: (row) => KIND_LABEL[row.kind],
    cell: ({ row }) => <Badge>{KIND_LABEL[row.original.kind]}</Badge>,
  },
  {
    id: 'name',
    header: '对象',
    accessorFn: (row) => row.name,
    cell: ({ row }) => (
      <span className="inline-flex min-w-0 items-baseline gap-1.5">
        <span className="font-medium">{row.original.name}</span>
        <span
          className="inline-block max-w-[190px] truncate align-bottom font-mono text-xs text-muted-foreground"
          title={row.original.id}
        >
          {row.original.id}
        </span>
      </span>
    ),
  },
  {
    id: 'version',
    header: '版本',
    accessorFn: (row) => row.version,
    cell: ({ row }) => <span className="font-mono text-xs">{row.original.version}</span>,
  },
  {
    id: 'submittedBy',
    header: '提交者',
    accessorFn: (row) => row.submittedBy ?? '',
    cell: ({ row }) =>
      row.original.submittedBy ?? <span className="text-muted-foreground">机器通道</span>,
  },
  {
    id: 'createdAt',
    header: '提交时间',
    accessorFn: (row) => row.createdAt,
    cell: ({ row }) => (
      <span className="font-mono text-xs">{formatActivityTime(row.original.createdAt)}</span>
    ),
  },
  {
    id: 'actions',
    header: '操作',
    cell: ({ row }) => (
      <Button variant="ghost" size="xs" asChild>
        <Link to={KIND_PAGE[row.original.kind]}>审核</Link>
      </Button>
    ),
  },
];

export function PendingQueueCard({
  items,
  onRetry,
}: {
  items: PendingItem[];
  onRetry: () => void;
}) {
  const { table, pager } = useTableQuery({
    data: items,
    columns,
    getRowId: (row) => row.key,
    paging: { kind: 'all' },
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>待发布队列</h2>
        </CardTitle>
        <CardDescription>按提交时间倒序；审核发布只支持单条</CardDescription>
        {items.length > 0 ? (
          <CardAction>
            <Badge>{`${items.length} 项`}</Badge>
          </CardAction>
        ) : null}
      </CardHeader>
      <DataTable
        table={table}
        caption="待发布队列：专家与插件等待审核发布的版本"
        status="ready"
        onRetry={onRetry}
        empty={{
          icon: InboxIcon,
          title: '没有等待审核的版本',
          desc: '专家与插件的新提交会出现在这里；技能提交即发布，不进入队列。',
        }}
        pager={pager}
        summary={items.length > 0 ? `共 ${items.length} 个版本等待审核发布` : undefined}
        note={items.length > 0 ? '按提交时间倒序' : undefined}
      />
    </Card>
  );
}
