/**
 * @file 云端治理页
 * @desc 按账号管理云 home：开通停用、版本切换、插件与配置同步；页头不传功能说明。
 * @author TraeCode
 */
import { useEffect, useMemo, useState } from 'react';

import { CloudHomeActions, type CloudHomeAction } from '@/components/cloud-homes/CloudHomeActions';
import { CloudHomePluginsDialog } from '@/components/cloud-homes/CloudHomePluginsDialog';
import { CloudHomesListCard } from '@/components/cloud-homes/CloudHomesListCard';
import { RuntimeApproveCard } from '@/components/cloud-homes/RuntimeApproveCard';
import { PageForbiddenPanel, StatePanel } from '@/components/common/StatePanel';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { listAccounts } from '@/contracts/accounts';
import { listAdminExtensions } from '@/contracts/catalog';
import {
  getAdminCloudHomeEntry,
  getCloudApprovedRuntime,
  listCloudHomes,
  listCloudRuntimeCandidates,
} from '@/contracts/cloud-homes';
import { toActionError } from '@/lib/action-error';
import { cloudHomeEntryHref } from '@/lib/cloud-home-entry';
import { toast } from 'sonner';
import { useRemoteData } from '@/hooks/useRemoteData';
import {
  catalogPluginEntries,
  mergeAccountsWithHomes,
  needsCloudHomePoll,
} from '@/lib/cloud-homes-view';

const POLL_MS = 3000;
const POLL_FAILS = 3;

export function CloudHomes() {
  const accountsRemote = useRemoteData(
    (signal) => listAccounts(signal).then((r) => r.accounts),
    [],
  );
  const homesRemote = useRemoteData((signal) => listCloudHomes(signal), [], {
    retainOnRefreshError: true,
  });
  const runtimeRemote = useRemoteData((signal) => getCloudApprovedRuntime(signal), []);
  const runtimeCandidatesRemote = useRemoteData(
    (signal) => listCloudRuntimeCandidates(signal).then((r) => r.preparations),
    [],
  );
  const extensionsRemote = useRemoteData(
    (signal) => listAdminExtensions(signal).then((r) => r.extensions),
    [],
  );

  const [action, setAction] = useState<CloudHomeAction | null>(null);
  const [pluginsUser, setPluginsUser] = useState<string | null>(null);

  const status = homesRemote.status;
  const forbidden = status === 'forbidden' || accountsRemote.status === 'forbidden';

  const homes = homesRemote.forcedEmpty ? [] : (homesRemote.data ?? []);

  const rows = useMemo(() => {
    if (accountsRemote.status !== 'ready' || homesRemote.status !== 'ready') return [];
    return mergeAccountsWithHomes(accountsRemote.data ?? [], homes);
  }, [accountsRemote.data, accountsRemote.status, homes, homesRemote.status]);

  const polling =
    homesRemote.status === 'ready' &&
    homesRemote.refreshFailures < POLL_FAILS &&
    needsCloudHomePoll(homes);

  useEffect(() => {
    if (!polling) return;
    const id = window.setInterval(() => homesRemote.reload(), POLL_MS);
    return () => window.clearInterval(id);
  }, [polling, homesRemote.reload]);

  const approved =
    runtimeRemote.status === 'ready' ? (runtimeRemote.data?.desktopVersion ?? null) : null;
  const runtimePreparing = runtimeCandidatesRemote.data?.some(
    (version) => version.status === 'pending' || version.status === 'preparing',
  );
  useEffect(() => {
    if (!runtimePreparing) return;
    const id = window.setInterval(runtimeCandidatesRemote.reload, POLL_MS);
    return () => window.clearInterval(id);
  }, [runtimePreparing, runtimeCandidatesRemote.reload]);
  const pluginCatalog = useMemo(() => {
    if (extensionsRemote.status !== 'ready' || !extensionsRemote.data) return [];
    return catalogPluginEntries(extensionsRemote.data);
  }, [extensionsRemote.data, extensionsRemote.status]);
  const openCloudHome = async (username: string) => {
    const w = window.open('about:blank', '_blank');
    try {
      const { url, bridge } = await getAdminCloudHomeEntry(username);
      if (!w) {
        toast.error(toActionError(new Error('failed')).message);
        return;
      }
      const href = cloudHomeEntryHref(bridge, url);
      const fallbackReplace = () => {
        try {
          w.location.replace(href);
        } catch (replaceErr) {
          try {
            w.close();
          } catch {
            /* 已关则忽略 */
          }
          toast.error(toActionError(replaceErr).message);
        }
      };
      try {
        w.document.open();
        w.document.write(
          `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><script>location.replace(${JSON.stringify(href)});</script></body></html>`,
        );
        w.document.close();
        if (w.closed) {
          fallbackReplace();
        }
      } catch {
        fallbackReplace();
      }
    } catch (err) {
      w?.close();
      toast.error(toActionError(err).message);
    }
  };

  const reloadAll = () => {
    accountsRemote.reload();
    homesRemote.reload();
    runtimeRemote.reload();
    runtimeCandidatesRemote.reload();
    extensionsRemote.reload();
  };

  const refreshing =
    accountsRemote.refreshing ||
    homesRemote.refreshing ||
    runtimeRemote.refreshing ||
    runtimeCandidatesRemote.refreshing ||
    extensionsRemote.refreshing;

  const header = <PageHeader title="云端服务" />;

  if (forbidden) {
    return (
      <>
        {header}
        <Card>
          <PageForbiddenPanel />
        </Card>
      </>
    );
  }

  if (status === 'error' || accountsRemote.status === 'error') {
    return (
      <>
        {header}
        <Card>
          <StatePanel
            tone="danger"
            title="加载失败"
            desc="列表没有返回，请重试；持续出现请提供请求时间。"
            actions={
              <Button variant="outline" size="sm" onClick={reloadAll}>
                重试
              </Button>
            }
          />
        </Card>
      </>
    );
  }

  return (
    <>
      {header}
      <RuntimeApproveCard
        approved={approved}
        preparations={runtimeCandidatesRemote.data ?? []}
        preparationStatus={runtimeCandidatesRemote.status}
        status={runtimeRemote.status}
        refreshing={runtimeRemote.refreshing || runtimeCandidatesRemote.refreshing}
        onRefresh={() => {
          runtimeRemote.reload();
          runtimeCandidatesRemote.reload();
        }}
        onPreparationRetry={runtimeCandidatesRemote.reload}
        onDone={reloadAll}
      />
      <CloudHomesListCard
        rows={rows}
        approved={approved}
        status={status}
        refreshing={refreshing}
        onRefresh={reloadAll}
        onProvision={(username) => setAction({ type: 'provision', username })}
        onStop={(username) => setAction({ type: 'stop', username })}
        onStart={(username) => setAction({ type: 'start', username })}
        onMaterialize={(username) => setAction({ type: 'materialize', username })}
        onPlugins={setPluginsUser}
        onOpen={openCloudHome}
      />
      <CloudHomeActions
        action={action}
        onClose={() => setAction(null)}
        onDone={() => {
          const wasPlugin = action?.type === 'plugin-install' || action?.type === 'plugin-remove';
          setAction(null);
          reloadAll();
          if (wasPlugin) setPluginsUser(null);
        }}
      />
      <CloudHomePluginsDialog
        username={pluginsUser}
        catalog={pluginCatalog}
        open={pluginsUser !== null}
        onClose={() => setPluginsUser(null)}
        onRequestAction={(next) => setAction(next)}
      />
    </>
  );
}
