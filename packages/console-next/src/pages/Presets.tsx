/**
 * @file 专家页
 * @desc 原型 v3/presets.html：页头、三指标、列表与版本链。发布 / 禁用 / 启用经确认框，成功后重拉列表与治理快照。
 *   目录没有控制台新建入口，页头不放「新建专家」
 * @author TraeCode
 */
import { useMemo, useState } from 'react';
import { RefreshCwIcon } from 'lucide-react';

import { MetricCard } from '@/components/common/MetricCard';
import { PageForbiddenPanel } from '@/components/common/StatePanel';
import { PageHeader } from '@/components/layout/PageHeader';
import { PresetConfirm, type PresetAction } from '@/components/presets/PresetConfirm';
import { PresetGrantSheet } from '@/components/presets/PresetGrantSheet';
import { PresetListCard } from '@/components/presets/PresetListCard';
import { PresetSheet } from '@/components/presets/PresetSheet';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { listPresets, type Preset } from '@/contracts/catalog';
import { refreshGovernanceSnapshot } from '@/hooks/useGovernanceSnapshot';
import { useRemoteData } from '@/hooks/useRemoteData';
import { presetRows, type PresetRow } from '@/lib/catalog-view';

const NO_PRESETS: Preset[] = [];

export function Presets() {
  const remote = useRemoteData((signal) => listPresets(signal).then((res) => res.presets), []);
  const presets = remote.forcedEmpty ? NO_PRESETS : (remote.data ?? NO_PRESETS);
  const rows = useMemo(() => presetRows(presets), [presets]);
  const [viewing, setViewing] = useState<PresetRow | null>(null);
  const [granting, setGranting] = useState<PresetRow | null>(null);
  const [grantRefreshKey, setGrantRefreshKey] = useState(0);
  const [action, setAction] = useState<PresetAction | null>(null);

  const ready = remote.status === 'ready';
  const stats = useMemo(() => {
    let published = 0;
    let disabled = 0;
    let drafts = 0;
    for (const row of rows) {
      if (row.bucket === 'published') published += 1;
      if (row.bucket === 'disabled') disabled += 1;
      if (row.draft) drafts += 1;
    }
    return { published, disabled, drafts };
  }, [rows]);
  const count = (n: number) => (ready ? String(n) : '—');

  const reload = () => {
    remote.reload();
    void refreshGovernanceSnapshot();
  };

  const header = (
    <PageHeader
      title="专家"
      badge={<Badge>内容资产</Badge>}
      desc="专家由人格、声明的插件、包内技能与包内工具构成。草稿必须逐条发布；发布中的版本才能被终端拉取。"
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
      <section aria-label="专家概况" className="grid grid-cols-3 gap-4 max-[900px]:grid-cols-1">
        <MetricCard
          label="已发布"
          dot="ok"
          value={count(stats.published)}
          unit={ready ? '个' : undefined}
          hint="终端可拉取的专家"
        />
        <MetricCard
          label="待发布版本"
          dot="warn"
          emphasis={ready && stats.drafts > 0 ? 'warn' : undefined}
          value={count(stats.drafts)}
          unit={ready ? '个' : undefined}
          hint="每个数字是一个尚未发布的草稿版本"
        />
        <MetricCard
          label="已禁用"
          value={count(stats.disabled)}
          unit={ready ? '个' : undefined}
          hint="禁用后新会话不再看到该专家"
        />
      </section>
      <PresetListCard
        rows={rows}
        status={remote.status}
        refreshing={remote.refreshing}
        onRetry={reload}
        onView={setViewing}
        onGrant={setGranting}
        onPublish={(row) => setAction({ kind: 'publish', row })}
        onDisable={(row) => setAction({ kind: 'disable', row })}
        onEnable={(row) => setAction({ kind: 'enable', row })}
        onDelete={(row) => setAction({ kind: 'delete', row })}
      />
      <PresetGrantSheet
        row={granting}
        onClose={() => setGranting(null)}
        onDone={() => {
          setGranting(null);
          setGrantRefreshKey((key) => key + 1);
        }}
      />
      <PresetSheet
        row={viewing}
        grantRefreshKey={grantRefreshKey}
        onClose={() => setViewing(null)}
      />
      <PresetConfirm action={action} onClose={() => setAction(null)} onDone={reload} />
    </>
  );
}
