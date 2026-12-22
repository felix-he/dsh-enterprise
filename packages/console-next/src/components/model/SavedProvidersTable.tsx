/**
 * @file 已保存模型提供商列表
 * @desc 统一展示 catalog 与 custom 行；前端全量加载，无批量操作。
 * @author felix-he
 */
import { useMemo } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { ServerIcon } from 'lucide-react';

import { DataTable } from '@/components/common/DataTable';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { AdminSavedProvider } from '@/contracts/model-providers';
import type { RemoteStatus } from '@/hooks/useRemoteData';
import { useTableQuery } from '@/hooks/useTableQuery';
import { PROVIDER_PROTOCOLS } from '@/lib/provider-catalog-form';

const PROTOCOL_LABELS = new Map<string, string>(
  PROVIDER_PROTOCOLS.map((protocol) => [protocol.value, protocol.label]),
);

function protocolLabel(value: string): string {
  return PROTOCOL_LABELS.get(value) ?? value;
}

function kindLabel(kind: AdminSavedProvider['kind']): string {
  return kind === 'catalog' ? '目录内' : '自定义';
}

export function SavedProvidersTable({
  providers,
  status,
  refreshing,
  onRetry,
  onEdit,
  onDelete,
}: {
  providers: AdminSavedProvider[];
  status: RemoteStatus;
  refreshing: boolean;
  onRetry: () => void;
  onEdit: (provider: AdminSavedProvider) => void;
  onDelete: (provider: AdminSavedProvider) => void;
}) {
  const columns = useMemo<ColumnDef<AdminSavedProvider>[]>(
    () => [
      {
        id: 'kind',
        header: '类型',
        cell: ({ row }) => <Badge variant="neutral">{kindLabel(row.original.kind)}</Badge>,
      },
      {
        id: 'providerId',
        header: '提供商 id',
        meta: { identifier: true },
        cell: ({ row }) => (
          <span
            className="inline-block max-w-[190px] truncate font-mono text-xs"
            title={row.original.providerId}
          >
            {row.original.providerId}
          </span>
        ),
      },
      {
        id: 'displayName',
        header: '显示名',
        cell: ({ row }) => (
          <span className="inline-block max-w-48 truncate" title={row.original.displayName}>
            {row.original.displayName}
          </span>
        ),
      },
      {
        id: 'protocol',
        header: '协议',
        cell: ({ row }) => (
          <span className="text-xs text-muted-foreground">
            {protocolLabel(row.original.protocol)}
          </span>
        ),
      },
      {
        id: 'baseUrl',
        header: 'API 地址',
        meta: { fill: true },
        cell: ({ row }) => (
          <span
            className="inline-block max-w-[190px] truncate font-mono text-xs text-muted-foreground"
            title={row.original.baseUrl}
          >
            {row.original.baseUrl}
          </span>
        ),
      },
      {
        id: 'apiKeySaved',
        header: '密钥',
        cell: ({ row }) =>
          row.original.apiKeySaved ? (
            <Badge variant="ok">已保存</Badge>
          ) : (
            <Badge variant="outline">未配置</Badge>
          ),
      },
      {
        id: 'modelCount',
        header: '模型数',
        meta: { align: 'right' },
        cell: ({ row }) => (
          <span className="block text-right font-medium tabular-nums">
            {row.original.models.length}
          </span>
        ),
      },
      {
        id: 'actions',
        header: '操作',
        cell: ({ row }) => (
          <>
            <Button size="xs" variant="outline" onClick={() => onEdit(row.original)}>
              编辑
            </Button>
            <Button size="xs" variant="destructive-outline" onClick={() => onDelete(row.original)}>
              删除
            </Button>
          </>
        ),
      },
    ],
    [onDelete, onEdit],
  );

  const { table, pager } = useTableQuery({
    data: providers,
    columns,
    getRowId: (row) => row.providerId,
    paging: { kind: 'all' },
    pageSize: 50,
  });

  const summary =
    providers.length > 0 && providers.length <= 50 ? (
      <span>共 {providers.length} 条</span>
    ) : undefined;

  return (
    <DataTable
      table={table}
      caption="已保存模型提供商：类型、id、协议地址、密钥状态与模型数量"
      status={status}
      refreshing={refreshing}
      onRetry={onRetry}
      pager={pager}
      summary={summary}
      empty={{
        icon: ServerIcon,
        title: '还没有已保存提供商',
        desc: '添加后员工登录同步将整表写入本机 llm-pi-ai 用户区。先在提供商目录维护可选 id 与端点。',
      }}
    />
  );
}
