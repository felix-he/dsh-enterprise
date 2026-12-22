/**
 * @file 模型配置页
 * @desc 官方 DeepSeek 密钥与已保存提供商统一列表（治理端模型配置页）。
 * @author felix-he
 */
import { useMemo, useState } from 'react';
import { PlusIcon } from 'lucide-react';

import { DeepSeekKeyCard } from '@/components/model/DeepSeekKeyCard';
import { DefaultModelCard } from '@/components/model/DefaultModelCard';
import { ModelProviderDialog } from '@/components/model/ModelProviderDialog';
import { SavedProvidersTable } from '@/components/model/SavedProvidersTable';
import { DangerConfirm, type DangerRequest } from '@/components/common/FormDialog';
import { PageForbiddenPanel } from '@/components/common/StatePanel';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  deleteModelProvider,
  listModelProviders,
  type AdminSavedProvider,
} from '@/contracts/model-providers';
import { useAuth } from '@/hooks/useAuth';
import { useRemoteData } from '@/hooks/useRemoteData';

const NO_PROVIDERS: AdminSavedProvider[] = [];

export function Model() {
  const { role, status: authStatus } = useAuth();
  const remote = useRemoteData((signal) => listModelProviders(signal), []);
  const [draft, setDraft] = useState<AdminSavedProvider | null | undefined>(undefined);
  const [deleting, setDeleting] = useState<AdminSavedProvider | null>(null);
  const providers = remote.forcedEmpty ? NO_PROVIDERS : (remote.data?.providers ?? NO_PROVIDERS);

  const deleteRequest = useMemo<DangerRequest | null>(() => {
    if (!deleting) return null;
    const target = deleting;
    return {
      title: `删除提供商 ${target.displayName}`,
      impacts: [
        '从企业模型配置中删除这一条；员工下次登录同步后本机不再下发。',
        '不影响提供商目录中的预设条目。',
        '删除后不可恢复，需重新添加并填写模型与密钥。',
      ],
      confirmLabel: '删除提供商',
      tone: 'destructive',
      successMessage: '提供商已删除',
      run: () => deleteModelProvider(target.providerId).then(() => undefined),
    };
  }, [deleting]);

  const header = (
    <PageHeader
      title="模型"
      badge={<Badge>治理配置</Badge>}
      desc="维护全员桌面模型配置，员工登录后写入本机官方位置。"
    />
  );

  if (authStatus === 'authed' && role !== 'admin') {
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
      <Tabs defaultValue="default-model">
        <div className="border-b">
          <TabsList variant="line" className="h-auto bg-transparent">
            <TabsTrigger value="default-model">默认模型</TabsTrigger>
            <TabsTrigger value="providers">提供商</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="default-model" className="flex flex-col gap-4">
          <DeepSeekKeyCard />
          <DefaultModelCard />
        </TabsContent>
        <TabsContent value="providers">
          <Card>
            <CardHeader className="border-b">
              <CardTitle>已保存提供商</CardTitle>
              <CardDescription>
                目录内与自定义提供商统一维护；登录下发整表替换用户区 llm-pi-ai，不与本机合并。
              </CardDescription>
              {authStatus === 'authed' && role === 'admin' ? (
                <CardAction>
                  <Button onClick={() => setDraft(null)}>
                    <PlusIcon />
                    添加提供商
                  </Button>
                </CardAction>
              ) : null}
            </CardHeader>
            <SavedProvidersTable
              providers={providers}
              status={remote.status}
              refreshing={remote.refreshing}
              onRetry={remote.reload}
              onEdit={setDraft}
              onDelete={setDeleting}
            />
          </Card>
        </TabsContent>
      </Tabs>
      {draft !== undefined ? (
        <ModelProviderDialog
          key={draft?.providerId ?? 'new'}
          provider={draft}
          onClose={() => setDraft(undefined)}
          onDone={remote.reload}
        />
      ) : null}
      <DangerConfirm
        request={deleteRequest}
        onClose={() => setDeleting(null)}
        onDone={remote.reload}
      />
    </>
  );
}
