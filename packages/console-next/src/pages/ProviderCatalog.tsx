/**
 * @file 提供商目录页
 * @desc 管理员维护预设提供商列表。添加与编辑走对话框，删除走危险确认。
 * @author felix-he
 */
import { useMemo, useState } from 'react';
import { PlusIcon } from 'lucide-react';

import { DangerConfirm, type DangerRequest } from '@/components/common/FormDialog';
import { PageForbiddenPanel } from '@/components/common/StatePanel';
import { ProviderCatalogDialog } from '@/components/provider-catalog/ProviderCatalogDialog';
import { ProviderCatalogTable } from '@/components/provider-catalog/ProviderCatalogTable';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  deleteProviderCatalog,
  listProviderCatalog,
  type CatalogProviderRow,
} from '@/contracts/provider-catalog';
import { useAuth } from '@/hooks/useAuth';
import { useRemoteData } from '@/hooks/useRemoteData';

const NO_PROVIDERS: CatalogProviderRow[] = [];

export function ProviderCatalog() {
  const { role, status: authStatus } = useAuth();
  const remote = useRemoteData((signal) => listProviderCatalog(signal), []);
  const [draft, setDraft] = useState<CatalogProviderRow | null | undefined>(undefined);
  const [deleting, setDeleting] = useState<CatalogProviderRow | null>(null);
  const providers = remote.forcedEmpty ? NO_PROVIDERS : (remote.data?.providers ?? NO_PROVIDERS);

  const deleteRequest = useMemo<DangerRequest | null>(() => {
    if (!deleting) return null;
    const target = deleting;
    return {
      title: `删除提供商 ${target.displayName}`,
      impacts: [
        '只从提供商目录删除这一条。',
        '已经抄进模型文档的显示名、协议和地址不会改变。',
        '删除后不能再从目录选用这个 id，除非重新添加。',
      ],
      confirmLabel: '删除提供商',
      tone: 'destructive',
      successMessage: '提供商已删除',
      run: () => deleteProviderCatalog(target.id).then(() => undefined),
    };
  }, [deleting]);

  const header = (
    <PageHeader
      title="提供商目录"
      badge={<Badge>内容模板</Badge>}
      desc="供模型管理快速选用。只记录提供商 id、显示名，以及多组 API 协议和地址。"
      actions={
        <Button onClick={() => setDraft(null)}>
          <PlusIcon />
          添加提供商
        </Button>
      }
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
      <Card>
        <ProviderCatalogTable
          providers={providers}
          status={remote.status}
          refreshing={remote.refreshing}
          onRetry={remote.reload}
          onEdit={setDraft}
          onDelete={setDeleting}
        />
      </Card>
      {draft !== undefined ? (
        <ProviderCatalogDialog
          key={draft?.id ?? 'new'}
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
