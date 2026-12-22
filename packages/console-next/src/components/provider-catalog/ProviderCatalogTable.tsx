/**
 * @file 提供商目录列表
 * @desc 默认四列：提供商 id、显示名、每组协议与地址、更新时间。不做搜索和分页。
 * @author felix-he
 */
import { useMemo } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { NetworkIcon } from 'lucide-react';

import { DataTable } from '@/components/common/DataTable';
import { Button } from '@/components/ui/button';
import type { CatalogEndpoint, CatalogProviderRow } from '@/contracts/provider-catalog';
import type { RemoteStatus } from '@/hooks/useRemoteData';
import { useTableQuery } from '@/hooks/useTableQuery';
import { formatRecordTime } from '@/lib/format';
import { PROVIDER_PROTOCOLS } from '@/lib/provider-catalog-form';

const PROTOCOL_LABELS = new Map<string, string>(
  PROVIDER_PROTOCOLS.map((protocol) => [protocol.value, protocol.label]),
);

function protocolLabel(value: string): string {
  return PROTOCOL_LABELS.get(value) ?? value;
}

function EndpointList({ endpoints }: { endpoints: CatalogEndpoint[] }) {
  if (endpoints.length === 0) return <span className="text-muted-foreground">—</span>;
  return (
    <ul className="flex flex-col gap-2">
      {endpoints.map((endpoint) => (
        <li key={`${endpoint.protocol}\n${endpoint.baseUrl}`} className="min-w-0">
          <div>{protocolLabel(endpoint.protocol)}</div>
          <div className="break-all font-mono text-xs text-muted-foreground">
            {endpoint.baseUrl}
          </div>
        </li>
      ))}
    </ul>
  );
}

export function ProviderCatalogTable({
  providers,
  status,
  refreshing,
  onRetry,
  onEdit,
  onDelete,
}: {
  providers: CatalogProviderRow[];
  status: RemoteStatus;
  refreshing: boolean;
  onRetry: () => void;
  onEdit: (provider: CatalogProviderRow) => void;
  onDelete: (provider: CatalogProviderRow) => void;
}) {
  const columns = useMemo<ColumnDef<CatalogProviderRow>[]>(
    () => [
      {
        id: 'providerId',
        header: '提供商 id',
        meta: { identifier: true },
        cell: ({ row }) => <span className="font-mono text-xs">{row.original.providerId}</span>,
      },
      {
        id: 'displayName',
        header: '显示名',
        cell: ({ row }) => (
          <span className="inline-block max-w-48 truncate">{row.original.displayName}</span>
        ),
      },
      {
        id: 'endpoints',
        header: '协议与地址',
        meta: { fill: true, wrap: true },
        cell: ({ row }) => <EndpointList endpoints={row.original.endpoints} />,
      },
      {
        id: 'updatedAt',
        header: '更新时间',
        cell: ({ row }) => (
          <span className="font-mono text-xs">{formatRecordTime(row.original.updatedAt)}</span>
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
  const { table } = useTableQuery({
    data: providers,
    columns,
    getRowId: (row) => row.id,
    paging: { kind: 'all' },
    pageSize: 500,
  });

  return (
    <DataTable
      table={table}
      caption="预设提供商：id、显示名、每组协议与地址、更新时间"
      status={status}
      refreshing={refreshing}
      onRetry={onRetry}
      empty={{
        icon: NetworkIcon,
        title: '还没有提供商',
        desc: '添加后可在模型管理里选用。这里只记录 id、显示名和协议地址，不含密钥和模型。',
      }}
    />
  );
}
