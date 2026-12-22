/**
 * @file 知识库页
 * @desc 原型 v3/kb.html 的两个 Tab：知识库与访问凭据。装载是同步 multipart；授权全量替换；
 *   有效凭据可吊销。刷新索引与注销不渲染。访问审计在独立的知识库访问页
 * @author TraeCode
 */
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { RefreshCwIcon, UploadIcon } from 'lucide-react';

import { PageForbiddenPanel } from '@/components/common/StatePanel';
import { CredentialListCard } from '@/components/kb/CredentialListCard';
import { GrantSheet } from '@/components/kb/GrantSheet';
import { RevokeCredentialDialog } from '@/components/kb/RevokeCredentialDialog';
import { UploadVaultDialog } from '@/components/kb/UploadVaultDialog';
import { VaultListCard, type VaultRow } from '@/components/kb/VaultListCard';
import { VaultSheet } from '@/components/kb/VaultSheet';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  listKbCredentials,
  listKbGrants,
  listKbVaults,
  type KbCredential,
  type KbVault,
} from '@/contracts/kb';
import { refreshGovernanceSnapshot } from '@/hooks/useGovernanceSnapshot';
import { useRemoteData } from '@/hooks/useRemoteData';

const NO_VAULTS: KbVault[] = [];
const NO_CREDENTIALS: KbCredential[] = [];
const CREDENTIAL_LIMIT = 200;

export function Kb() {
  const navigate = useNavigate();
  const vaultsRemote = useRemoteData(async (signal) => {
    const { vaults } = await listKbVaults(signal);
    const counts = await Promise.all(
      vaults.map(async (vault) => {
        try {
          const { grants } = await listKbGrants(vault.vaultId, signal);
          return [vault.vaultId, grants.length] as const;
        } catch (error) {
          if (error instanceof DOMException && error.name === 'AbortError') throw error;
          return [vault.vaultId, null] as const;
        }
      }),
    );
    return { vaults, grantCounts: Object.fromEntries(counts) };
  }, []);
  const credentialsRemote = useRemoteData(
    (signal) => listKbCredentials({ limit: CREDENTIAL_LIMIT, offset: 0 }, signal),
    [],
  );

  const vaults = vaultsRemote.forcedEmpty ? NO_VAULTS : (vaultsRemote.data?.vaults ?? NO_VAULTS);
  const rows = useMemo<VaultRow[]>(
    () =>
      vaults.map((vault) => ({
        ...vault,
        loaded: vault.indexedAt !== null,
        grantCount: vaultsRemote.data?.grantCounts[vault.vaultId] ?? null,
      })),
    [vaults, vaultsRemote.data?.grantCounts],
  );
  const credentials = credentialsRemote.forcedEmpty
    ? NO_CREDENTIALS
    : (credentialsRemote.data?.credentials ?? NO_CREDENTIALS);

  const reloadVaults = () => {
    vaultsRemote.reload();
    void refreshGovernanceSnapshot();
  };

  const [uploading, setUploading] = useState<KbVault | null | undefined>(undefined);
  const [granting, setGranting] = useState<KbVault | null>(null);
  const [viewing, setViewing] = useState<VaultRow | null>(null);
  const [revoking, setRevoking] = useState<KbCredential | null>(null);

  const header = (
    <PageHeader
      title="知识库"
      badge={<Badge>资源授权</Badge>}
      desc="知识库是客户端检索的语料边界：每个库独立索引，按账号逐个授权；访问凭据决定客户端能拉取哪些库。"
      actions={
        <>
          <Button
            variant="outline"
            disabled={vaultsRemote.status === 'loading' || vaultsRemote.refreshing}
            onClick={reloadVaults}
          >
            <RefreshCwIcon className={vaultsRemote.refreshing ? 'animate-spin' : undefined} />
            刷新
          </Button>
          <Button onClick={() => setUploading(null)}>
            <UploadIcon />
            装载
          </Button>
        </>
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

  return (
    <>
      {header}
      <Card>
        <Tabs defaultValue="vaults">
          <div className="border-b px-4">
            <TabsList variant="line" className="h-auto bg-transparent">
              <TabsTrigger value="vaults">{`知识库 ${vaultsRemote.status === 'ready' ? vaults.length : ''}`}</TabsTrigger>
              <TabsTrigger value="credentials">{`访问凭据 ${credentialsRemote.status === 'ready' ? (credentialsRemote.data?.total ?? 0) : ''}`}</TabsTrigger>
            </TabsList>
          </div>
          <TabsContent value="vaults">
            <VaultListCard
              rows={rows}
              status={vaultsRemote.status}
              refreshing={vaultsRemote.refreshing}
              onRetry={reloadVaults}
              onUpload={setUploading}
              onGrant={setGranting}
              onView={setViewing}
              onMaintain={(row) => navigate(`/kb-maintain/${encodeURIComponent(row.vaultId)}`)}
            />
          </TabsContent>
          <TabsContent value="credentials">
            {credentialsRemote.status === 'forbidden' ? (
              <PageForbiddenPanel />
            ) : (
              <CredentialListCard
                credentials={credentials}
                total={credentialsRemote.data?.total ?? credentials.length}
                status={credentialsRemote.status}
                refreshing={credentialsRemote.refreshing}
                onRetry={credentialsRemote.reload}
                onRevoke={setRevoking}
              />
            )}
          </TabsContent>
        </Tabs>
      </Card>
      <UploadVaultDialog
        open={uploading !== undefined}
        initial={uploading ?? null}
        onClose={() => setUploading(undefined)}
        onDone={() => {
          setUploading(undefined);
          reloadVaults();
        }}
      />
      <GrantSheet
        vault={granting}
        onClose={() => setGranting(null)}
        onDone={() => {
          setGranting(null);
          reloadVaults();
        }}
      />
      <VaultSheet row={viewing} onClose={() => setViewing(null)} />
      <RevokeCredentialDialog
        credential={revoking}
        onClose={() => setRevoking(null)}
        onDone={() => {
          setRevoking(null);
          credentialsRemote.reload();
        }}
      />
    </>
  );
}
