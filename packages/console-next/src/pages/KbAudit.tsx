/**
 * @file 知识库访问页
 * @desc 原型 v3/kb-audit.html：页头（刷新 + 导出 CSV）→ 四指标 → 访问记录列表。审计为服务端分页（每页 20），
 *   动作 / 知识库 / 账号筛选作为查询参数，筛选变化回到第 1 页；接口只返回筛选后的总数，
 *   故「访问记录」用 total，拒绝、涉及账号与涉及知识库按本页统计并在标签中注明。
 *   知识库选项取治理快照（与侧栏同源），账号选项取账号列表；后端无导出端点，「导出 CSV」按 §10.3 置灰
 * @author TraeCode
 */
import { useEffect, useMemo, useState } from 'react';
import { DownloadIcon, RefreshCwIcon } from 'lucide-react';

import { CapabilityGap } from '@/components/common/CapabilityGap';
import { ALL_OPTION } from '@/components/common/DataToolbar';
import { MetricCard } from '@/components/common/MetricCard';
import { PageForbiddenPanel } from '@/components/common/StatePanel';
import {
  KB_AUDIT_PAGE_SIZE,
  KbAuditListCard,
  type KbAuditFilters,
} from '@/components/kb-audit/KbAuditListCard';
import { KbAuditSheet } from '@/components/kb-audit/KbAuditSheet';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { CAPABILITIES } from '@/config/capabilities';
import { listAccounts } from '@/contracts/accounts';
import { listKbAudit, type KbAuditAction, type KbAuditEvent } from '@/contracts/kb';
import { useGovernanceSnapshot } from '@/hooks/useGovernanceSnapshot';
import { useRemoteData } from '@/hooks/useRemoteData';
import { formatCount } from '@/lib/format';

const NO_EVENTS: KbAuditEvent[] = [];
const INITIAL_FILTERS: KbAuditFilters = {
  action: ALL_OPTION,
  vaultId: ALL_OPTION,
  accountId: ALL_OPTION,
};

function pick(value: string): string | undefined {
  return value === ALL_OPTION ? undefined : value;
}

function mostFrequent(values: string[]): string | null {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  const [top] = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return top ? top[0] : null;
}

export function KbAudit() {
  const [filters, setFilters] = useState<KbAuditFilters>(INITIAL_FILTERS);
  const [page, setPage] = useState(1);
  const [viewing, setViewing] = useState<KbAuditEvent | null>(null);

  const remote = useRemoteData(
    (signal) =>
      listKbAudit(
        {
          action: pick(filters.action) as KbAuditAction | undefined,
          vaultId: pick(filters.vaultId),
          accountId: pick(filters.accountId),
          limit: KB_AUDIT_PAGE_SIZE,
          offset: (page - 1) * KB_AUDIT_PAGE_SIZE,
        },
        signal,
      ),
    [filters, page],
  );
  const accounts = useRemoteData((signal) => listAccounts(signal).then((res) => res.accounts), []);
  const { snapshot } = useGovernanceSnapshot();

  const events = remote.forcedEmpty ? NO_EVENTS : (remote.data?.events ?? NO_EVENTS);
  const total = remote.forcedEmpty ? 0 : (remote.data?.total ?? 0);
  const ready = remote.status === 'ready';
  const loading = remote.status === 'loading';
  const pageCount = Math.max(1, Math.ceil(total / KB_AUDIT_PAGE_SIZE));

  // 刷新后总数变少时页码可能越界：回到最后一页
  useEffect(() => {
    if (ready && page > pageCount) setPage(pageCount);
  }, [ready, page, pageCount]);

  const vaults = useMemo(() => (snapshot?.vaults.ok ? snapshot.vaults.data : []), [snapshot]);
  const vaultOptions = useMemo(
    () =>
      vaults.map((vault) => ({ value: vault.vaultId, label: vault.displayName || vault.vaultId })),
    [vaults],
  );
  const vaultNames = useMemo(
    () =>
      new Map(
        vaults
          .filter((vault) => vault.displayName)
          .map((vault) => [vault.vaultId, vault.displayName]),
      ),
    [vaults],
  );
  const accountOptions = useMemo(
    () => (accounts.data ?? []).map((account) => ({ value: account.id, label: account.username })),
    [accounts.data],
  );

  const stats = useMemo(() => {
    const denied = events.filter((event) => event.action === 'denied');
    const accountIds = new Set(events.map((event) => event.accountId));
    const vaultIds = events
      .map((event) => event.vaultId)
      .filter((vaultId): vaultId is string => vaultId !== null);
    return {
      denied: denied.length,
      deniedVaults: new Set(denied.map((event) => event.vaultId)).size,
      accounts: accountIds.size,
      vaults: new Set(vaultIds).size,
      topVault: mostFrequent(vaultIds),
    };
  }, [events]);

  const changeFilters = (next: KbAuditFilters) => {
    setFilters(next);
    setPage(1);
  };
  const count = (n: number) => (ready ? formatCount(n) : '—');

  const header = (
    <PageHeader
      title="知识库访问"
      badge={<Badge>审计</Badge>}
      desc="记录每一次知识库读写与拒绝：谁、在哪个库、访问了哪个路径、用哪个凭据。拒绝记录用于回答「为什么看不到」。"
      actions={
        <>
          <Button variant="outline" disabled={loading || remote.refreshing} onClick={remote.reload}>
            <RefreshCwIcon className={remote.refreshing ? 'animate-spin' : undefined} />
            刷新
          </Button>
          {CAPABILITIES.exportCsv ? null : (
            <CapabilityGap reason="后端没有访问审计导出接口。">
              <Button variant="outline" disabled>
                <DownloadIcon />
                导出 CSV
              </Button>
            </CapabilityGap>
          )}
        </>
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
      <section
        aria-label="访问概况"
        className="grid grid-cols-4 gap-4 max-[1360px]:grid-cols-2 max-[900px]:grid-cols-1"
      >
        <MetricCard
          label="访问记录"
          value={count(total)}
          unit={ready ? '条' : undefined}
          hint={ready ? '按当前筛选，含拒绝记录' : undefined}
          loading={loading}
        />
        <MetricCard
          label="本页拒绝"
          dot="danger"
          emphasis={ready && stats.denied > 0 ? 'danger' : undefined}
          value={count(stats.denied)}
          unit={ready ? '条' : undefined}
          hint={
            ready
              ? stats.denied > 0
                ? `涉及 ${stats.deniedVaults} 个知识库，均在读取前拒绝`
                : '本页没有拒绝'
              : undefined
          }
          loading={loading}
        />
        <MetricCard
          label="本页涉及账号"
          value={count(stats.accounts)}
          unit={ready ? '个' : undefined}
          loading={loading}
        />
        <MetricCard
          label="本页涉及知识库"
          value={count(stats.vaults)}
          unit={ready ? '个' : undefined}
          hint={ready && stats.topVault ? `${stats.topVault} 访问最频繁` : undefined}
          loading={loading}
        />
      </section>
      <KbAuditListCard
        events={events}
        total={total}
        page={Math.min(page, pageCount)}
        onPageChange={setPage}
        filters={filters}
        onFiltersChange={changeFilters}
        vaultOptions={vaultOptions}
        accountOptions={accountOptions}
        status={remote.status}
        refreshing={remote.refreshing}
        onRefresh={remote.reload}
        onView={setViewing}
      />
      <KbAuditSheet event={viewing} vaultNames={vaultNames} onClose={() => setViewing(null)} />
    </>
  );
}
