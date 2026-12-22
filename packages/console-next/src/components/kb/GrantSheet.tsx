/**
 * @file 知识库授权
 * @desc 可读与可写分列勾选，保存走 PUT 全量替换。可写蕴含可读。至少一名可读账号。
 *   已禁用账号仍可保留授权：服务端允许禁用账号留在名单里，重新启用后恢复可用
 * @author TraeCode
 */
import { z } from 'zod';

import { FormDialog } from '@/components/common/FormDialog';
import { PageForbiddenPanel, StatePanel } from '@/components/common/StatePanel';
import { Alert, AlertBody, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { listAccounts, type Account } from '@/contracts/accounts';
import {
  listKbGrants,
  replaceKbGrants,
  type KbGrant,
  type KbVault,
  type KbGrantInput,
} from '@/contracts/kb';
import { useRemoteData } from '@/hooks/useRemoteData';
import { useZodForm } from '@/hooks/useZodForm';
import { FIELD_MESSAGES } from '@/lib/form-rules';
import { cn } from '@/lib/utils';
import { InfoIcon } from 'lucide-react';

const ROLE_TEXT: Record<Account['role'], string> = { admin: '管理员', user: '普通账号' };

const schema = z
  .object({
    grants: z.array(
      z.object({
        accountId: z.string(),
        canRead: z.boolean(),
        canWrite: z.boolean(),
      }),
    ),
  })
  .refine((v) => v.grants.some((g) => g.canRead), {
    message: FIELD_MESSAGES.grantAccounts,
    path: ['grants'],
  })
  .refine((v) => v.grants.every((g) => !g.canWrite || g.canRead), {
    message: '可写须先勾选可读',
    path: ['grants'],
  });

function grantsToRows(accounts: Account[], grants: KbGrant[]) {
  const byId = new Map(grants.map((g) => [g.accountId, g.canWrite]));
  return accounts.map((account) => {
    const canRead = byId.has(account.id);
    return {
      accountId: account.id,
      canRead,
      canWrite: canRead && (byId.get(account.id) ?? false),
    };
  });
}

function rowsToPayload(
  rows: { accountId: string; canRead: boolean; canWrite: boolean }[],
): KbGrantInput[] {
  return rows
    .filter((r) => r.canRead)
    .map((r) => ({ accountId: r.accountId, canWrite: r.canWrite }));
}

export function GrantSheet({
  vault,
  onClose,
  onDone,
}: {
  vault: KbVault | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const remote = useRemoteData(
    async (signal) => {
      if (!vault) return null;
      const [accounts, grants] = await Promise.all([
        listAccounts(signal).then((res) => res.accounts),
        listKbGrants(vault.vaultId, signal).then((res) => res.grants),
      ]);
      return {
        vaultId: vault.vaultId,
        accounts,
        rows: grantsToRows(accounts, grants),
      };
    },
    [vault?.vaultId],
  );

  const ready = remote.data?.vaultId === vault?.vaultId ? remote.data : null;

  if (!vault) return null;
  if (!ready) {
    return (
      <Sheet open onOpenChange={(next) => (next ? undefined : onClose())}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>{`授权 · ${vault.displayName}`}</SheetTitle>
            <SheetDescription>{vault.vaultId}</SheetDescription>
          </SheetHeader>
          <SheetBody>
            {remote.status === 'forbidden' ? (
              <PageForbiddenPanel />
            ) : remote.status === 'error' ? (
              <StatePanel
                tone="danger"
                title="加载失败"
                desc="授权名单没有返回，请重试。"
                actions={
                  <Button variant="outline" size="sm" onClick={remote.reload}>
                    重试
                  </Button>
                }
              />
            ) : (
              <Skeleton className="h-40" />
            )}
          </SheetBody>
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <GrantForm
      key={`${ready.vaultId}:${ready.rows.map((r) => `${r.accountId}:${r.canWrite}`).join(',')}`}
      vault={vault}
      accounts={ready.accounts}
      initialRows={ready.rows}
      onClose={onClose}
      onDone={onDone}
    />
  );
}

function GrantForm({
  vault,
  accounts,
  initialRows,
  onClose,
  onDone,
}: {
  vault: KbVault;
  accounts: Account[];
  initialRows: { accountId: string; canRead: boolean; canWrite: boolean }[];
  onClose: () => void;
  onDone: () => void;
}) {
  const form = useZodForm(schema, { grants: initialRows });
  const rows = form.watch('grants');

  const setRow = (accountId: string, patch: Partial<{ canRead: boolean; canWrite: boolean }>) => {
    const next = rows.map((r) => {
      if (r.accountId !== accountId) return r;
      const merged = { ...r, ...patch };
      if (!merged.canRead) merged.canWrite = false;
      return merged;
    });
    form.setValue('grants', next, { shouldValidate: true });
  };

  return (
    <FormDialog
      open
      container="sheet"
      sheetSize="wide"
      onOpenChange={(next) => (next ? undefined : onClose())}
      title={`授权 · ${vault.displayName}`}
      description={`${vault.vaultId} · 可读可投稿分列 · 保存时全量替换`}
      form={form}
      submitLabel="保存授权"
      successMessage="授权已保存，名单已全量替换"
      onSubmit={async ({ grants: formRows }) => {
        await replaceKbGrants(vault.vaultId, rowsToPayload(formRows));
      }}
      onSuccess={onDone}
    >
      <Alert>
        <InfoIcon />
        <AlertBody>
          <AlertTitle>可读与可写</AlertTitle>
          <AlertDescription>
            勾选可读即可浏览与检索；可写还表示可向该库收件投稿（含可读）。保存时全量替换，至少保留一名可读账号。
          </AlertDescription>
        </AlertBody>
      </Alert>
      <FormField
        control={form.control}
        name="grants"
        render={() => (
          <FormItem>
            <FormLabel>{`账号（${accounts.length}）`}</FormLabel>
            <div
              role="group"
              aria-label="授权账号可读可写"
              className="overflow-hidden rounded-md border aria-invalid:border-danger"
            >
              <div className="grid grid-cols-[1fr_auto_auto] gap-2 border-b bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                <span>账号</span>
                <span className="w-14 text-center">可读</span>
                <span className="w-14 text-center">可写</span>
              </div>
              {accounts.map((account) => {
                const row = rows.find((r) => r.accountId === account.id)!;
                return (
                  <div
                    key={account.id}
                    className={cn(
                      'grid grid-cols-[1fr_auto_auto] items-center gap-2 border-b px-3 py-2.5 last:border-b-0',
                      account.disabled && 'opacity-45',
                    )}
                  >
                    <div className="min-w-0">
                      <span className="block truncate text-sm">
                        {account.displayName || account.username} · {account.username}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {account.disabled
                          ? '已禁用 · 重新启用后授权仍然有效'
                          : ROLE_TEXT[account.role]}
                      </span>
                      {account.disabled ? (
                        <Badge variant="danger" className="mt-1">
                          已禁用
                        </Badge>
                      ) : account.role === 'admin' ? (
                        <Badge className="mt-1">管理员</Badge>
                      ) : null}
                    </div>
                    <div className="flex w-14 justify-center">
                      <Checkbox
                        checked={row.canRead}
                        disabled={account.disabled}
                        onCheckedChange={(checked) =>
                          setRow(account.id, { canRead: checked === true })
                        }
                        aria-label={`${account.username} 可读`}
                      />
                    </div>
                    <div className="flex w-14 justify-center">
                      <Checkbox
                        checked={row.canWrite}
                        disabled={account.disabled || !row.canRead}
                        onCheckedChange={(checked) =>
                          setRow(account.id, { canWrite: checked === true })
                        }
                        aria-label={`${account.username} 可写`}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
            <FormMessage />
          </FormItem>
        )}
      />
    </FormDialog>
  );
}
