/**
 * @file 知识库维护
 * @desc 按篇编辑、快照、待审合入；与知识库装载/授权页分离
 * @author felix-he
 */
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { FilePenLineIcon } from 'lucide-react';
import { PageForbiddenPanel } from '@/components/common/StatePanel';
import { DocWorkspace } from '@/components/kb-maintain/DocWorkspace';
import { SubmissionPanel } from '@/components/kb-maintain/SubmissionPanel';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { listKbVaults, type KbVault } from '@/contracts/kb';
import { useRemoteData } from '@/hooks/useRemoteData';

export function KbMaintain() {
  const { vaultId: paramVaultId } = useParams();
  const navigate = useNavigate();
  const vaultsRemote = useRemoteData(async (signal) => {
    const { vaults } = await listKbVaults(signal);
    return vaults.filter((v) => v.indexedAt !== null);
  }, []);

  const [pendingCount, setPendingCount] = useState<number | null>(null);
  const vaults = vaultsRemote.data ?? [];
  const activeVault = useMemo(
    () => vaults.find((v) => v.vaultId === paramVaultId) ?? null,
    [vaults, paramVaultId],
  );

  useEffect(() => {
    setPendingCount(null);
  }, [paramVaultId]);

  const header = (
    <PageHeader
      title="知识库维护"
      badge={<Badge variant="outline">按篇写入</Badge>}
      desc="编辑正式库 markdown、管理快照与审核收件。正文增量不经整包上传。"
      actions={
        vaults.length > 0 ? (
          <div className="flex items-center gap-2 text-sm">
            <span className="text-muted-foreground">当前库</span>
            <Select
              value={activeVault ? activeVault.vaultId : undefined}
              onValueChange={(id) => navigate(`/kb-maintain/${encodeURIComponent(id)}`)}
            >
              <SelectTrigger className="w-[240px]" aria-label="当前库">
                <SelectValue placeholder="选择知识库…" />
              </SelectTrigger>
              <SelectContent>
                {vaults.map((v: KbVault) => (
                  <SelectItem key={v.vaultId} value={v.vaultId}>
                    {v.displayName} ({v.vaultId})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : (
          <Button variant="outline" asChild>
            <Link to="/kb">前往装载</Link>
          </Button>
        )
      }
    />
  );

  if (vaultsRemote.status === 'forbidden') {
    return (
      <>
        {header}
        <Card>
          <PageForbiddenPanel />
        </Card>
      </>
    );
  }

  if (!paramVaultId) {
    return (
      <>
        {header}
        <Card className="p-8 text-center text-muted-foreground">
          <FilePenLineIcon className="mx-auto mb-2 size-8 opacity-60" />
          <p>请从上方选择已装载的知识库，或在「知识库」列表中点击「维护」。</p>
        </Card>
      </>
    );
  }

  if (!activeVault && vaultsRemote.status === 'ready') {
    return (
      <>
        {header}
        <Card className="p-6 text-sm text-muted-foreground">
          未找到已装载的知识库 <span className="font-mono">{paramVaultId}</span>。
        </Card>
      </>
    );
  }

  return (
    <>
      {header}
      <Tabs defaultValue="docs">
        <div className="border-b">
          <TabsList variant="line" className="h-auto bg-transparent">
            <TabsTrigger value="docs">文档</TabsTrigger>
            <TabsTrigger value="review">
              {pendingCount === null ? '待审' : `待审 ${pendingCount}`}
            </TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="docs">
          <DocWorkspace key={paramVaultId} vaultId={paramVaultId} />
        </TabsContent>
        <TabsContent value="review" forceMount className="data-[state=inactive]:hidden">
          <SubmissionPanel
            key={paramVaultId}
            vaultId={paramVaultId}
            onPendingCount={setPendingCount}
          />
        </TabsContent>
      </Tabs>
    </>
  );
}
