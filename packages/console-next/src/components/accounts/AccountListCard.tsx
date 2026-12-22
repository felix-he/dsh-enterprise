/**
 * @file 账号列表卡
 * @desc 原型 accounts.html「账号」视图。角色只作展示，不参与渲染分支（§9.1）。
 *   已禁用隐藏重置与禁用、显示启用；当前登录账号隐藏禁用（不能把自己锁在门外，这是对象状态不是角色）
 * @author TraeCode
 */
import { useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { UsersIcon } from 'lucide-react';

import { DataTable } from '@/components/common/DataTable';
import { ALL_OPTION, DataToolbar, ToolbarChips } from '@/components/common/DataToolbar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { Account } from '@/contracts/accounts';
import type { RemoteStatus } from '@/hooks/useRemoteData';
import { useTableQuery } from '@/hooks/useTableQuery';
import { formatRecordTime } from '@/lib/format';

const ROLE_TEXT: Record<Account['role'], string> = { admin: '管理员', user: '普通账号' };

export interface AccountListCardProps {
  accounts: Account[];
  selfId: string | null;
  status: RemoteStatus;
  refreshing: boolean;
  onRetry: () => void;
  onResetPassword: (account: Account) => void;
  onDisable: (account: Account) => void;
  onEnable: (account: Account) => void;
}

function useColumns(
  props: Omit<AccountListCardProps, 'accounts' | 'status' | 'refreshing' | 'onRetry'>,
) {
  const { selfId, onResetPassword, onDisable, onEnable } = props;
  return useMemo<ColumnDef<Account>[]>(
    () => [
      {
        id: 'username',
        header: '账号',
        meta: { identifier: true },
        cell: ({ row }) => (
          <span className="flex min-w-0 flex-col">
            <span className="truncate font-mono text-xs">{row.original.username}</span>
            <span className="truncate font-mono text-xs text-muted-foreground">
              {row.original.id}
            </span>
          </span>
        ),
      },
      {
        id: 'displayName',
        header: '显示名',
        cell: ({ row }) =>
          row.original.displayName || <span className="text-muted-foreground">—</span>,
      },
      {
        id: 'role',
        header: '角色',
        accessorFn: (row) => row.role,
        filterFn: 'equals',
        cell: ({ row }) => <Badge>{ROLE_TEXT[row.original.role]}</Badge>,
      },
      {
        id: 'state',
        header: '状态',
        accessorFn: (row) => (row.disabled ? 'disabled' : 'active'),
        filterFn: 'equals',
        cell: ({ row }) =>
          row.original.disabled ? (
            <Badge variant="danger">已禁用</Badge>
          ) : (
            <Badge variant="ok">正常</Badge>
          ),
      },
      {
        id: 'createdAt',
        header: '创建时间',
        cell: ({ row }) => (
          <span className="font-mono text-xs">{formatRecordTime(row.original.createdAt)}</span>
        ),
      },
      {
        id: 'actions',
        header: '操作',
        cell: ({ row }) =>
          row.original.disabled ? (
            <Button size="xs" onClick={() => onEnable(row.original)}>
              启用
            </Button>
          ) : (
            <>
              <Button size="xs" variant="outline" onClick={() => onResetPassword(row.original)}>
                重置密码
              </Button>
              {row.original.id === selfId ? null : (
                <Button
                  size="xs"
                  variant="destructive-outline"
                  onClick={() => onDisable(row.original)}
                >
                  禁用
                </Button>
              )}
            </>
          ),
      },
    ],
    [onDisable, onEnable, onResetPassword, selfId],
  );
}

export function AccountListCard(props: AccountListCardProps) {
  const { accounts, status, refreshing, onRetry } = props;
  const [role, setRole] = useState(ALL_OPTION);
  const [state, setState] = useState(ALL_OPTION);
  const [query, setQuery] = useState('');
  const columns = useColumns(props);
  const { table, pager, filtered, rowCount } = useTableQuery({
    data: accounts,
    columns,
    getRowId: (row) => row.id,
    paging: { kind: 'all' },
    filters: {
      role: role === ALL_OPTION ? undefined : role,
      state: state === ALL_OPTION ? undefined : state,
    },
    search: {
      query,
      text: (row) => `${row.username} ${row.displayName ?? ''} ${row.id}`,
    },
  });

  const admins = accounts.filter((account) => account.role === 'admin').length;
  const disabled = accounts.filter((account) => account.disabled).length;
  const ready = status === 'ready';

  return (
    <>
      <DataToolbar
        search={{ value: query, onChange: setQuery, placeholder: '搜索账号或姓名' }}
        chips={
          <>
            <ToolbarChips
              label="按角色筛选"
              value={role}
              onChange={setRole}
              options={[
                { value: ALL_OPTION, label: '全部', count: accounts.length },
                { value: 'admin', label: '管理员', count: admins },
                { value: 'user', label: '普通账号', count: accounts.length - admins },
              ]}
            />
            <ToolbarChips
              label="按状态筛选"
              value={state}
              onChange={setState}
              options={[
                { value: ALL_OPTION, label: '全部' },
                { value: 'active', label: '正常', count: accounts.length - disabled },
                { value: 'disabled', label: '已禁用', count: disabled },
              ]}
            />
          </>
        }
        count={ready ? rowCount : undefined}
        countNote={
          role !== ALL_OPTION || state !== ALL_OPTION || query.trim() ? '前端过滤' : undefined
        }
        onRefresh={onRetry}
        refreshing={refreshing}
      />
      <DataTable
        table={table}
        caption="治理端账号：用户名、显示名、角色、状态与创建时间"
        status={status}
        refreshing={refreshing}
        onRetry={onRetry}
        filtered={filtered}
        empty={{
          icon: UsersIcon,
          title: '还没有账号',
          desc: '创建账号后会显示在这里。初始密码需要线下转交。',
          filteredTitle: '没有匹配的账号',
          filteredDesc: '调整角色、状态或搜索关键词。',
        }}
        rowState={(row) => (row.disabled ? { tone: 'muted' } : undefined)}
        pager={pager}
        summary={
          ready && accounts.length > 0
            ? `${admins} 个管理员、${accounts.length - admins} 个普通账号；${disabled} 个已禁用`
            : undefined
        }
        note="角色只有两级，不做自定义角色"
      />
    </>
  );
}
