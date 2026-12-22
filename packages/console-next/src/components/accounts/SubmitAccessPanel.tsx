/**
 * @file 提交权限
 * @desc 白名单按用户名全量替换：开关是保存前的草稿，成功后用服务端返回的名单重拉，不做乐观更新。
 *   管理员即使不在名单里也能铸造提交凭据，这与「只看白名单」的原型文案不同，以服务端判定为准。
 *   新建凭据只为当前登录账号铸造，明文只在结果框里显示一次
 * @author TraeCode
 */
import { useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { InfoIcon, Loader2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { CopyableText } from '@/components/common/CopyableText';
import { DataTable } from '@/components/common/DataTable';
import {
  ActionErrorAlert,
  DangerConfirm,
  type DangerRequest,
} from '@/components/common/FormDialog';
import { PageForbiddenPanel } from '@/components/common/StatePanel';
import { Alert, AlertBody, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import {
  listSubmitCredentials,
  listSubmitGrants,
  mintSubmitCredential,
  replaceSubmitGrants,
  revokeSubmitCredential,
  type Account,
  type SubmitCredential,
} from '@/contracts/accounts';
import { useRemoteData, type RemoteStatus } from '@/hooks/useRemoteData';
import { useTableQuery } from '@/hooks/useTableQuery';
import { toActionError, type ActionError } from '@/lib/action-error';
import { formatActivityTime } from '@/lib/format';
import { CREDENTIAL_STATUS } from '@/lib/status';

const ROLE_TEXT: Record<Account['role'], string> = { admin: '管理员', user: '普通账号' };

function sameUsernames(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const left = [...a].sort();
  const right = [...b].sort();
  return left.every((name, index) => name === right[index]);
}

export function SubmitAccessPanel({ accounts }: { accounts: Account[] }) {
  const grantsRemote = useRemoteData(
    (signal) => listSubmitGrants(signal).then((res) => res.usernames),
    [],
  );
  const credentialsRemote = useRemoteData(
    (signal) => listSubmitCredentials(signal).then((res) => res.credentials),
    [],
  );
  const serverNames = grantsRemote.data ?? [];
  const [draft, setDraft] = useState<string[] | null>(null);
  const selected = draft ?? serverNames;
  const dirty = draft !== null && !sameUsernames(draft, serverNames);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<ActionError | null>(null);
  const [minting, setMinting] = useState(false);
  const [minted, setMinted] = useState<{ token: string; expiresAt: string } | null>(null);
  const [revoking, setRevoking] = useState<SubmitCredential | null>(null);

  const toggle = (username: string, on: boolean) => {
    const base = new Set(draft ?? serverNames);
    if (on) base.add(username);
    else base.delete(username);
    setDraft([...base]);
  };

  const save = async () => {
    setSaving(true);
    setSaveError(null);
    try {
      await replaceSubmitGrants(selected);
    } catch (error) {
      setSaving(false);
      const actionError = toActionError(error);
      if (actionError.kind === 'unauthorized') {
        toast.error(actionError.message);
        return;
      }
      setSaveError(actionError);
      return;
    }
    setSaving(false);
    setDraft(null);
    toast.success('提交白名单已保存');
    grantsRemote.reload();
  };

  const revokeRequest = useMemo<DangerRequest | null>(() => {
    if (!revoking) return null;
    return {
      title: `吊销提交凭据 ${revoking.id}`,
      confirmLabel: '吊销',
      tone: 'destructive',
      successMessage: '已吊销提交凭据',
      impacts: [
        '使用该凭据的提交会立即失败。',
        '不影响该账号的登录会话。',
        '可以再为当前账号铸造一枚新凭据，明文只显示一次。',
      ],
      run: async () => {
        await revokeSubmitCredential(revoking.id);
      },
    };
  }, [revoking]);

  const mintRequest = useMemo<DangerRequest | null>(() => {
    if (!minting) return null;
    return {
      title: '为当前账号铸造提交凭据',
      confirmLabel: '铸造',
      successMessage: '提交凭据已铸造',
      impacts: [
        '凭据属于当前登录账号，不是独立的机器身份。',
        '明文只在下一步显示一次，关闭后无法再查看。',
        '管理员不在白名单内也可以铸造；普通账号必须先被加入白名单。',
      ],
      run: async () => {
        const mintedCredential = await mintSubmitCredential();
        setMinted(mintedCredential);
      },
    };
  }, [minting]);

  if (grantsRemote.status === 'forbidden' || credentialsRemote.status === 'forbidden') {
    return <PageForbiddenPanel />;
  }

  return (
    <div className="flex flex-col">
      <div className="px-4 pt-4">
        <Alert>
          <InfoIcon />
          <AlertBody>
            <AlertTitle>提交资格是白名单，外加管理员</AlertTitle>
            <AlertDescription>
              管理员即使不在名单里也可以铸造提交凭据。普通账号只有被加入名单后才能提交。保存会用当前勾选全量替换名单。
            </AlertDescription>
          </AlertBody>
        </Alert>
      </div>
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <div>
          <h2 className="text-title font-semibold">可提交账号</h2>
          <p className="text-xs text-muted-foreground">当前 {selected.length} 个账号在白名单中</p>
        </div>
        <Button
          size="sm"
          disabled={!dirty || saving || grantsRemote.status !== 'ready'}
          onClick={() => void save()}
        >
          {saving ? <Loader2Icon className="animate-spin" /> : null}
          保存更改
        </Button>
      </div>
      {saveError ? (
        <div className="px-4 pb-3">
          <ActionErrorAlert error={saveError} onRefresh={grantsRemote.reload} />
        </div>
      ) : null}
      <AllowlistTable
        accounts={accounts}
        selected={selected}
        status={grantsRemote.status}
        refreshing={grantsRemote.refreshing}
        onRetry={grantsRemote.reload}
        onToggle={toggle}
      />
      <div className="flex items-center justify-between gap-3 border-t px-4 py-3">
        <div>
          <h2 className="text-title font-semibold">提交凭据</h2>
          <p className="text-xs text-muted-foreground">
            绑定铸造时的账号，用于 CI 与构建机提交内容。
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={() => setMinting(true)}>
          新建凭据
        </Button>
      </div>
      <CredentialTable
        credentials={credentialsRemote.data ?? []}
        status={credentialsRemote.status}
        refreshing={credentialsRemote.refreshing}
        onRetry={credentialsRemote.reload}
        onRevoke={setRevoking}
      />
      <DangerConfirm
        request={revokeRequest}
        onClose={() => setRevoking(null)}
        onDone={credentialsRemote.reload}
      />
      <DangerConfirm
        request={mintRequest}
        onClose={() => setMinting(false)}
        onDone={credentialsRemote.reload}
      />
      <Dialog open={minted !== null} onOpenChange={(open) => (open ? undefined : setMinted(null))}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>提交凭据已铸造</DialogTitle>
            <DialogDescription>明文只显示这一次。请立即复制，关闭后无法再查看。</DialogDescription>
          </DialogHeader>
          <DialogBody>{minted ? <CopyableText value={minted.token} mono /> : null}</DialogBody>
          <DialogFooter>
            <Button onClick={() => setMinted(null)}>我已复制</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function AllowlistTable({
  accounts,
  selected,
  status,
  refreshing,
  onRetry,
  onToggle,
}: {
  accounts: Account[];
  selected: string[];
  status: RemoteStatus;
  refreshing: boolean;
  onRetry: () => void;
  onToggle: (username: string, on: boolean) => void;
}) {
  const chosen = useMemo(() => new Set(selected), [selected]);
  const columns = useMemo<ColumnDef<Account>[]>(
    () => [
      {
        id: 'account',
        header: '账号',
        cell: ({ row }) => (
          <span className="flex min-w-0 flex-col">
            <span className="truncate">
              {row.original.displayName || row.original.username}
              {row.original.disabled ? (
                <Badge variant="danger" className="ml-1">
                  已禁用
                </Badge>
              ) : null}
            </span>
            <span className="truncate font-mono text-xs text-muted-foreground">
              {row.original.username}
            </span>
          </span>
        ),
      },
      {
        id: 'role',
        header: '角色',
        cell: ({ row }) => <Badge>{ROLE_TEXT[row.original.role]}</Badge>,
      },
      {
        id: 'grant',
        header: '允许提交',
        cell: ({ row }) => (
          <Switch
            checked={chosen.has(row.original.username)}
            onCheckedChange={(on) => onToggle(row.original.username, on === true)}
            aria-label={`允许 ${row.original.username} 提交`}
            disabled={status !== 'ready'}
          />
        ),
      },
    ],
    [chosen, onToggle, status],
  );
  const { table } = useTableQuery({
    data: accounts,
    columns,
    getRowId: (row) => row.id,
    paging: { kind: 'all' },
  });
  return (
    <DataTable
      table={table}
      caption="提交白名单：账号、角色与是否允许提交"
      status={status}
      refreshing={refreshing}
      onRetry={onRetry}
      empty={{ title: '还没有账号', desc: '创建账号后才能加入提交白名单。' }}
      summary="白名单变更在保存后立即生效"
      note="禁用账号可以留在名单里，重新启用后恢复提交资格"
    />
  );
}

function CredentialTable({
  credentials,
  status,
  refreshing,
  onRetry,
  onRevoke,
}: {
  credentials: SubmitCredential[];
  status: RemoteStatus;
  refreshing: boolean;
  onRetry: () => void;
  onRevoke: (credential: SubmitCredential) => void;
}) {
  const columns = useMemo<ColumnDef<SubmitCredential>[]>(
    () => [
      {
        id: 'id',
        header: '凭据',
        meta: { identifier: true },
        cell: ({ row }) => <span className="font-mono text-xs">{row.original.id}</span>,
      },
      {
        id: 'owner',
        header: '归属',
        cell: ({ row }) =>
          row.original.username ?? <span className="text-muted-foreground">—</span>,
      },
      {
        id: 'status',
        header: '状态',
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
  const { table, pager } = useTableQuery({
    data: credentials,
    columns,
    getRowId: (row) => row.id,
    paging: { kind: 'all' },
  });
  return (
    <DataTable
      table={table}
      caption="提交凭据：标识、归属账号、状态、创建与到期"
      status={status}
      refreshing={refreshing}
      onRetry={onRetry}
      empty={{ title: '还没有提交凭据', desc: '为当前账号铸造后，凭据会显示在这里。' }}
      pager={pager}
      rowState={(row) => (row.status === 'active' ? undefined : { tone: 'muted' })}
      note={credentials.length >= 200 ? '仅最近 200 条' : '凭据绑定账号'}
    />
  );
}
