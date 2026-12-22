/**
 * @file 知识库访问记录列表卡
 * @desc 原型 kb-audit.html「访问记录」：工具栏（动作分段、知识库 / 账号下拉）+ 表格（时间 / 账号 / 动作 / 知识库 /
 *   路径或查询 / 字节 / 凭据 / 操作）。审计为服务端分页：筛选与页码由页面持有并作为查询参数，本卡不做前端过滤；
 *   接口无全文检索参数，故不提供搜索框（只搜本页会误导）。被拒绝行整行 danger
 * @author TraeCode
 */
import { useMemo } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { ShieldCheckIcon } from 'lucide-react';

import { DataTable } from '@/components/common/DataTable';
import {
  ALL_OPTION,
  DataToolbar,
  ToolbarSelect,
  type ToolbarOption,
} from '@/components/common/DataToolbar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { KbAuditAction, KbAuditEvent } from '@/contracts/kb';
import type { RemoteStatus } from '@/hooks/useRemoteData';
import { useTableQuery } from '@/hooks/useTableQuery';
import { formatBytes, formatCount, formatEventTime } from '@/lib/format';
import { KB_AUDIT_ACTION } from '@/lib/status';

export const KB_AUDIT_PAGE_SIZE = 20;

const ACTIONS: KbAuditAction[] = ['read', 'search', 'list', 'asset', 'denied'];

export interface KbAuditFilters {
  action: string;
  vaultId: string;
  accountId: string;
}

export interface KbAuditListCardProps {
  events: KbAuditEvent[];
  total: number;
  page: number;
  onPageChange: (page: number) => void;
  filters: KbAuditFilters;
  onFiltersChange: (next: KbAuditFilters) => void;
  vaultOptions: ToolbarOption[];
  accountOptions: ToolbarOption[];
  status: RemoteStatus;
  refreshing: boolean;
  onRefresh: () => void;
  onView: (event: KbAuditEvent) => void;
}

function useColumns(onView: KbAuditListCardProps['onView']) {
  return useMemo<ColumnDef<KbAuditEvent>[]>(
    () => [
      {
        id: 'occurredAt',
        header: '时间',
        cell: ({ row }) => (
          <span className="font-mono text-xs">{formatEventTime(row.original.occurredAt)}</span>
        ),
      },
      {
        id: 'account',
        header: '账号',
        meta: { identifier: true },
        cell: ({ row }) =>
          row.original.username ? (
            <span className="font-mono text-xs">{row.original.username}</span>
          ) : (
            <span className="text-muted-foreground">已删除账号</span>
          ),
      },
      {
        id: 'action',
        header: '动作',
        cell: ({ row }) => {
          const word = KB_AUDIT_ACTION[row.original.action];
          return <Badge variant={word.tone}>{word.label}</Badge>;
        },
      },
      {
        id: 'vaultId',
        header: '知识库',
        meta: { identifier: true },
        cell: ({ row }) =>
          row.original.vaultId === null ? (
            <span className="text-muted-foreground" title="列出可见知识库清单">
              —
            </span>
          ) : (
            <span className="font-mono text-xs">{row.original.vaultId}</span>
          ),
      },
      {
        id: 'target',
        header: '路径或查询',
        meta: { fill: true },
        cell: ({ row }) => {
          const target = row.original.targetPath ?? row.original.query;
          return target ? (
            <span className="font-mono text-xs" title={target}>
              {target}
            </span>
          ) : (
            <span className="text-muted-foreground">—</span>
          );
        },
      },
      {
        id: 'targetBytes',
        header: '字节',
        meta: { numeric: true },
        cell: ({ row }) =>
          row.original.targetBytes === null ? (
            <span className="text-muted-foreground">—</span>
          ) : (
            <span className="font-mono text-xs">{formatBytes(row.original.targetBytes)}</span>
          ),
      },
      {
        id: 'kctId',
        header: '凭据',
        meta: { identifier: true },
        cell: ({ row }) =>
          row.original.kctId === null ? (
            <span className="text-muted-foreground">—</span>
          ) : (
            <span className="font-mono text-xs">{row.original.kctId}</span>
          ),
      },
      {
        id: 'actions',
        header: '操作',
        cell: ({ row }) => (
          <Button variant="ghost" size="xs" onClick={() => onView(row.original)}>
            证据
          </Button>
        ),
      },
    ],
    [onView],
  );
}

export function KbAuditListCard({
  events,
  total,
  page,
  onPageChange,
  filters,
  onFiltersChange,
  vaultOptions,
  accountOptions,
  status,
  refreshing,
  onRefresh,
  onView,
}: KbAuditListCardProps) {
  const columns = useColumns(onView);
  const { table, pager } = useTableQuery({
    data: events,
    columns,
    getRowId: (row) => row.id,
    paging: { kind: 'server', page, total, onPageChange },
    pageSize: KB_AUDIT_PAGE_SIZE,
  });

  const ready = status === 'ready';
  const filtered =
    filters.action !== ALL_OPTION ||
    filters.vaultId !== ALL_OPTION ||
    filters.accountId !== ALL_OPTION;
  const pageDenied = events.filter((event) => event.action === 'denied').length;

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>访问记录</h2>
        </CardTitle>
        <CardDescription>
          按发生时间倒序；拒绝记录保留完整请求路径，便于核对授权名单
        </CardDescription>
        {ready && total > 0 ? (
          <CardAction>
            <Badge>{`共 ${formatCount(total)} 条`}</Badge>
          </CardAction>
        ) : null}
      </CardHeader>
      <DataToolbar
        seg={
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            aria-label="按动作筛选"
            value={filters.action}
            onValueChange={(next) => {
              if (next) onFiltersChange({ ...filters, action: next });
            }}
          >
            <ToggleGroupItem value={ALL_OPTION}>全部</ToggleGroupItem>
            {ACTIONS.map((action) => (
              <ToggleGroupItem key={action} value={action}>
                {KB_AUDIT_ACTION[action].label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        }
        filters={
          <>
            <ToolbarSelect
              label="按知识库筛选"
              allLabel="全部知识库"
              value={filters.vaultId}
              onChange={(vaultId) => onFiltersChange({ ...filters, vaultId })}
              options={vaultOptions}
            />
            <ToolbarSelect
              label="按账号筛选"
              allLabel="全部账号"
              value={filters.accountId}
              onChange={(accountId) => onFiltersChange({ ...filters, accountId })}
              options={accountOptions}
            />
          </>
        }
        count={ready ? total : undefined}
        countNote="服务端分页"
        onRefresh={onRefresh}
        refreshing={refreshing}
      />
      <DataTable
        table={table}
        caption="知识库访问记录：读取、检索、列目录、取附件与被拒绝的请求"
        status={status}
        refreshing={refreshing}
        onRetry={onRefresh}
        empty={{
          icon: ShieldCheckIcon,
          title: '还没有访问记录',
          desc: '终端用凭据访问知识库后，每次读取、检索与拒绝都会记录在这里。',
          filteredTitle: '没有匹配的访问记录',
          filteredDesc: '调整动作、知识库或结果条件。',
        }}
        filtered={filtered}
        rowState={(row) =>
          row.action === 'denied' ? { tone: 'danger', label: '被拒绝' } : undefined
        }
        pager={pager}
        summary={
          ready && events.length > 0
            ? `${formatCount(total)} 条记录 · 本页 ${events.length} 条，其中 ${pageDenied} 条被拒绝`
            : undefined
        }
        note={ready && events.length > 0 ? '按发生时间倒序' : undefined}
      />
    </Card>
  );
}
