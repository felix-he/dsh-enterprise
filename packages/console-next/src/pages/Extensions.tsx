/**
 * @file 插件与技能页
 * @desc 原型 v3/extensions.html：列表、审核详情、上架、下架与永久删除。控制台没有导入接口，页头只保留刷新。
 *   写操作成功后重拉列表与治理快照
 * @author TraeCode
 */
import { useState } from 'react';
import { RefreshCwIcon } from 'lucide-react';

import { PageForbiddenPanel } from '@/components/common/StatePanel';
import { ExtensionConfirm, type ExtensionAction } from '@/components/extensions/ExtensionConfirm';
import { ExtensionListCard } from '@/components/extensions/ExtensionListCard';
import { ExtensionSheet } from '@/components/extensions/ExtensionSheet';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { listAdminExtensions, type Extension } from '@/contracts/catalog';
import { refreshGovernanceSnapshot } from '@/hooks/useGovernanceSnapshot';
import { useRemoteData } from '@/hooks/useRemoteData';

const NO_EXTENSIONS: Extension[] = [];

export function Extensions() {
  const remote = useRemoteData(
    (signal) => listAdminExtensions(signal).then((res) => res.extensions),
    [],
  );
  const extensions = remote.forcedEmpty ? NO_EXTENSIONS : (remote.data ?? NO_EXTENSIONS);
  const [viewing, setViewing] = useState<Extension | null>(null);
  const [action, setAction] = useState<ExtensionAction | null>(null);

  const reload = () => {
    remote.reload();
    void refreshGovernanceSnapshot();
  };

  const header = (
    <PageHeader
      title="插件与技能"
      badge={<Badge>内容资产</Badge>}
      desc="插件扩展客户端能力，技能提供可复用的任务流程。上架前必须通过红线扫描；声明网络访问的插件要逐条列出域名与协议。"
      actions={
        <Button
          variant="outline"
          disabled={remote.status === 'loading' || remote.refreshing}
          onClick={reload}
        >
          <RefreshCwIcon className={remote.refreshing ? 'animate-spin' : undefined} />
          刷新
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
      <ExtensionListCard
        extensions={extensions}
        status={remote.status}
        refreshing={remote.refreshing}
        onRetry={reload}
        onReview={setViewing}
        onPublish={(extension) => setAction({ kind: 'publish', extension })}
        onUnpublish={(extension) => setAction({ kind: 'unpublish', extension })}
        onDelete={(extension) => setAction({ kind: 'delete', extension })}
      />
      <ExtensionSheet
        extension={viewing}
        onClose={() => setViewing(null)}
        onUnpublishVersion={(extension, version) =>
          setAction({ kind: 'unpublish', extension, version })
        }
      />
      <ExtensionConfirm
        action={action}
        onClose={() => setAction(null)}
        onDone={() => {
          setViewing(null);
          reload();
        }}
      />
    </>
  );
}
