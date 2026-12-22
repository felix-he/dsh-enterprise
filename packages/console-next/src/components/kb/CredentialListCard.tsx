/**
 * @file 知识库访问凭据
 * @desc 吊销只对有效凭据显示。管理端不能代铸，重新铸造整页只标一次缺口（§10.3）。
 *   列表最多取 200 条后在本地筛选、分页
 * @author TraeCode
 */
import { useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { KeyRoundIcon } from 'lucide-react';

import { CapabilityGap } from '@/components/common/CapabilityGap';
import { DataTable } from '@/components/common/DataTable';
import { ALL_OPTION, DataToolbar, ToolbarChips } from '@/components/common/DataToolbar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CAPABILITIES } from '@/config/capabilities';
import { credentialVaultIds, type KbCredential } from '@/contracts/kb';
import type { RemoteStatus } from '@/hooks/useRemoteData';
import { useTableQuery } from '@/hooks/useTableQuery';
import { formatActivityTime } from '@/lib/format';
import { CREDENTIAL_STATUS } from '@/lib/status';

export interface CredentialListCardProps {
  credentials: KbCredential[];
  /** 服务端总数，大于已加载条数时提示被截断 */
  total: number;
  status: RemoteStatus;
  refreshing: boolean;
  onRetry: () => void;
  onRevoke: (credential: KbCredential) => void;
}

function useColumns(onRevoke: CredentialListCardProps['onRevoke']) {
  return useMemo<ColumnDef<KbCredential>[]>(
    () => [
      {
        id: 'id',
        header: '凭据',
        meta: { identifier: true },
        cell: ({ row }) => <span className="font-mono text-xs">{row.original.id}</span>,
      },
      {
        id: 'account',
        header: '账号',
        cell: ({ row }) =>
          row.original.username ?? <span className="text-muted-foreground">—</span>,
      },
      {
        id: 'vaults',
        header: '授权库',
        cell: ({ row }) => {
          const ids = credentialVaultIds(row.original.vaults);
          return ids.length > 0 ? (
            <span className="font-mono text-xs">{ids.join('、')}</span>
          ) : (
            <span className="text-muted-foreground">—</span>
          );
        },
      },
      {
        id: 'status',
        header: '状态',
        accessorFn: (row) => row.status,
        filterFn: 'equals',
        cell: ({ row }) => {
          const word = CREDENTIAL_STATUS[row.original.status];
          return <Badge variant={word.tone}>{word.label}</Badge>;
        },
      },
      {
        id: 'createdAt',
        header: '创建',
        cell: ({ row }) => (
          <span className="font-mono text-xs">{formatActivityTime(row.original.createdAt)}</span>
        ),
      },
      {
        id: 'expiresAt',
        header: '到期',
        cell: ({ row }) => (
          <span className="font-mono text-xs">{formatActivityTime(row.original.expiresAt)}</span>
        ),
      },
      {
        id: 'actions',
        header: '操作',
        cell: ({ row }) =>
          row.original.status === 'active' ? (
            <Button size="xs" variant="destructive-outline" onClick={() => onRevoke(row.original)}>
              吊销
            </Button>
          ) : null,
      },
    ],
    [onRevoke],
  );
}

export function CredentialListCard({
  credentials,
  total,
  status,
  refreshing,
  onRetry,
  onRevoke,
}: CredentialListCardProps) {
  const [state, setState] = useState(ALL_OPTION);
  const [query, setQuery] = useState('');
  const columns = useColumns(onRevoke);
  const { table, pager, filtered, rowCount } = useTableQuery({
    data: credentials,
    columns,
    getRowId: (row) => row.id,
    paging: { kind: 'all' },
    filters: { status: state === ALL_OPTION ? undefined : state },
    search: {
      query,
      text: (row) => `${row.id} ${row.username ?? ''} ${credentialVaultIds(row.vaults).join(' ')}`,
    },
  });
  const counts = useMemo(() => {
    const byStatus = { active: 0, expired: 0, revoked: 0 };
    for (const credential of credentials) byStatus[credential.status] += 1;
    return byStatus;
  }, [credentials]);
  const ready = status === 'ready';

  return (
    <>
      <div className="flex items-center justify-end gap-2 px-4 pt-3">
        {CAPABILITIES.kctRemint ? null : (
          <CapabilityGap reason="需要管理端代铸接口：POST /api/kb/credentials 只为当前登录账号铸造，不能替其他账号重新铸造。">
            <Button size="sm" disabled>
              重新铸造
            </Button>
          </CapabilityGap>
        )}
      </div>
      <DataToolbar
        search={{ value: query, onChange: setQuery, placeholder: '搜索凭据标识或账号' }}
        chips={
          <ToolbarChips
            label="按凭据状态筛选"
            value={state}
            onChange={setState}
            options={[
              { value: ALL_OPTION, label: '全部', count: credentials.length },
              { value: 'active', label: '有效', count: counts.active },
              { value: 'expired', label: '已过期', count: counts.expired },
              { value: 'revoked', label: '已吊销', count: counts.revoked },
            ]}
          />
        }
        count={ready ? rowCount : undefined}
        countNote={total > credentials.length ? '仅最近 200 条' : undefined}
        onRefresh={onRetry}
        refreshing={refreshing}
      />
      <DataTable
        table={table}
        caption="知识库访问凭据：标识、账号、授权库、状态、创建与到期"
        status={status}
        refreshing={refreshing}
        onRetry={onRetry}
        filtered={filtered}
        empty={{
          icon: KeyRoundIcon,
          title: '还没有访问凭据',
          desc: '账号在已授权的前提下铸造凭据后，会显示在这里。',
          filteredTitle: '没有匹配的凭据',
          filteredDesc: '清空搜索或切换凭据状态。',
        }}
        rowState={(row) => (row.status === 'active' ? undefined : { tone: 'muted' })}
        pager={pager}
        summary={
          ready
            ? `${counts.active} 个有效、${counts.expired} 个已过期、${counts.revoked} 个已吊销`
            : undefined
        }
        note="凭据只绑定账号，不继承角色"
      />
    </>
  );
}
