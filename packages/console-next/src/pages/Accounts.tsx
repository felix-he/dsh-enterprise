/**
 * @file 账号与权限页
 * @desc 原型 v3/accounts.html：账号与提交权限两个视图。创建、禁用、启用、重置密码成功后重拉账号列表。
 *   提交白名单与提交凭据在第二个视图里保存或吊销，同样以服务端结果为准
 * @author TraeCode
 */
import { useState } from 'react';
import { PlusIcon } from 'lucide-react';

import { AccountListCard } from '@/components/accounts/AccountListCard';
import {
  AccountStatusDialog,
  type AccountStatusAction,
} from '@/components/accounts/AccountStatusDialog';
import { CreateAccountDialog } from '@/components/accounts/CreateAccountDialog';
import { ResetPasswordDialog } from '@/components/accounts/ResetPasswordDialog';
import { SubmitAccessPanel } from '@/components/accounts/SubmitAccessPanel';
import { PageForbiddenPanel } from '@/components/common/StatePanel';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { listAccounts, type Account } from '@/contracts/accounts';
import { useAuth } from '@/hooks/useAuth';
import { useRemoteData } from '@/hooks/useRemoteData';

const NO_ACCOUNTS: Account[] = [];

export function Accounts() {
  const { user } = useAuth();
  const remote = useRemoteData((signal) => listAccounts(signal).then((res) => res.accounts), []);
  const accounts = remote.forcedEmpty ? NO_ACCOUNTS : (remote.data ?? NO_ACCOUNTS);
  const [creating, setCreating] = useState(false);
  const [resetting, setResetting] = useState<Account | null>(null);
  const [statusAction, setStatusAction] = useState<AccountStatusAction | null>(null);

  const header = (
    <PageHeader
      title="账号与权限"
      badge={<Badge>访问控制</Badge>}
      desc="账号只有管理员与普通账号两级；提交发布是独立白名单。角色决定能进哪些治理页面，白名单决定能否向内容目录提交版本。"
      actions={
        <Button onClick={() => setCreating(true)}>
          <PlusIcon />
          创建账号
        </Button>
      }
    />
  );

  if (remote.status === 'forbidden') {
    return (
      <>
        {header}
        <Card>
          <PageForbiddenPanel />
        </Card>
      </>
    );
  }

  return (
    <>
      {header}
      <Card>
        <Tabs defaultValue="accounts">
          <div className="border-b px-4">
            <TabsList variant="line" className="h-auto bg-transparent">
              <TabsTrigger value="accounts">{`账号 ${remote.status === 'ready' ? accounts.length : ''}`}</TabsTrigger>
              <TabsTrigger value="submit">提交权限</TabsTrigger>
            </TabsList>
          </div>
          <TabsContent value="accounts">
            <AccountListCard
              accounts={accounts}
              selfId={user?.id ?? null}
              status={remote.status}
              refreshing={remote.refreshing}
              onRetry={remote.reload}
              onResetPassword={setResetting}
              onDisable={(account) => setStatusAction({ kind: 'disable', account })}
              onEnable={(account) => setStatusAction({ kind: 'enable', account })}
            />
          </TabsContent>
          <TabsContent value="submit">
            <SubmitAccessPanel accounts={accounts} />
          </TabsContent>
        </Tabs>
      </Card>
      <CreateAccountDialog
        open={creating}
        onClose={() => setCreating(false)}
        onDone={remote.reload}
      />
      <ResetPasswordDialog
        account={resetting}
        onClose={() => setResetting(null)}
        onDone={remote.reload}
      />
      <AccountStatusDialog
        action={statusAction}
        onClose={() => setStatusAction(null)}
        onDone={() => {
          setStatusAction(null);
          remote.reload();
        }}
      />
    </>
  );
}
