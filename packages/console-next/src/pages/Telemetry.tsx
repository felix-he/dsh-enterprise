/**
 * @file 遥测事件页
 * @desc 原型 v3/telemetry.html：页头（刷新 + 导出 CSV）→ 四指标 → 主栅格（左：事件列表；右 344px：级别 /
 *   版本 / 事件码分布），视口 ≤ 1360px 主栅格改单列。接口只接受 limit，固定拉最近 200 条，统计与过滤
 *   都在这 200 条内完成；server 不滚动清理，页头描述写拉取口径而非保留口径。
 *   后端无导出端点，「导出 CSV」按 §10.3 置灰并标注接口待补齐
 * @author TraeCode
 */
import { useCallback, useMemo, useState } from 'react';
import { DownloadIcon, RefreshCwIcon } from 'lucide-react';

import { CapabilityGap } from '@/components/common/CapabilityGap';
import { MetricCard } from '@/components/common/MetricCard';
import { PageForbiddenPanel } from '@/components/common/StatePanel';
import { PageHeader } from '@/components/layout/PageHeader';
import { TelemetryDistribution } from '@/components/telemetry/TelemetryDistribution';
import { TelemetryEventSheet } from '@/components/telemetry/TelemetryEventSheet';
import { TelemetryListCard } from '@/components/telemetry/TelemetryListCard';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { listTelemetryEvents, type TelemetryEvent } from '@/contracts/telemetry';
import { useRemoteData } from '@/hooks/useRemoteData';
import { formatActivityTime, formatCount } from '@/lib/format';
import { CAPABILITIES } from '@/config/capabilities';
import { summarizeTelemetry, telemetryView, type TelemetryView } from '@/lib/telemetry';
import type { TelemetryLevel } from '@/lib/status';

const NO_EVENTS: TelemetryEvent[] = [];

/** 某级别的事件码构成：全部同码写「全部为 X」，否则写最多的码 */
function levelHint(views: TelemetryView[], level: TelemetryLevel, none: string): string {
  const codes = new Map<string, number>();
  for (const v of views) {
    if (v.level === level) codes.set(v.code, (codes.get(v.code) ?? 0) + 1);
  }
  const [top] = [...codes.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  if (!top) return none;
  return codes.size === 1 ? `全部为 ${top[0]}` : `最多为 ${top[0]}（${top[1]} 条）`;
}

export function Telemetry() {
  const remote = useRemoteData((signal) => listTelemetryEvents(signal), []);
  const events = remote.forcedEmpty ? NO_EVENTS : (remote.data?.events ?? NO_EVENTS);
  const storedTotal = remote.forcedEmpty ? 0 : (remote.data?.total ?? null);
  const views = useMemo(() => events.map(telemetryView), [events]);
  const summary = useMemo(() => summarizeTelemetry(views), [views]);
  const [viewingId, setViewingId] = useState<string | null>(null);
  const viewing = viewingId ? (events.find((event) => event.id === viewingId) ?? null) : null;
  const openView = useCallback((view: TelemetryView) => setViewingId(view.id), []);

  const ready = remote.status === 'ready';
  const loading = remote.status === 'loading';
  const count = (n: number) => (ready ? formatCount(n) : '—');
  const header = (
    <PageHeader
      title="遥测事件"
      badge={<Badge>只读</Badge>}
      desc="客户端上报的运行事件，用于判断问题出在版本、设备还是网络。这里只读，不提供删除；列表只取最近 200 条。"
      actions={
        <>
          <Button variant="outline" disabled={loading || remote.refreshing} onClick={remote.reload}>
            <RefreshCwIcon className={remote.refreshing ? 'animate-spin' : undefined} />
            刷新
          </Button>
          {CAPABILITIES.exportCsv ? null : (
            <CapabilityGap reason="后端没有遥测导出接口。">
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
        aria-label="遥测概况"
        className="grid grid-cols-4 gap-4 max-[1360px]:grid-cols-2 max-[900px]:grid-cols-1"
      >
        <MetricCard
          label="最近上报"
          value={count(summary.total)}
          unit={ready ? '条' : undefined}
          hint={
            ready && summary.span
              ? `${formatActivityTime(summary.span.from)} – ${formatActivityTime(summary.span.to)}`
              : undefined
          }
          loading={loading}
        />
        <MetricCard
          label="错误"
          dot="danger"
          emphasis={ready && summary.levels.error > 0 ? 'danger' : undefined}
          value={count(summary.levels.error)}
          unit={ready ? '条' : undefined}
          hint={ready ? levelHint(views, 'error', '没有错误事件') : undefined}
          loading={loading}
        />
        <MetricCard
          label="警告"
          dot="warn"
          emphasis={ready && summary.levels.warn > 0 ? 'warn' : undefined}
          value={count(summary.levels.warn)}
          unit={ready ? '条' : undefined}
          hint={ready ? levelHint(views, 'warn', '没有警告事件') : undefined}
          loading={loading}
        />
        <MetricCard
          label="涉及设备"
          value="—"
          hint={ready ? `上报事件不含设备标识；覆盖 ${summary.versions} 个桌面版本` : undefined}
          badge={
            CAPABILITIES.telemetryDevice ? undefined : (
              <CapabilityGap reason="客户端上报不含设备标识，服务端也未保存资源属性中的设备字段。" />
            )
          }
          loading={loading}
        />
      </section>
      <div
        className="grid grid-cols-[minmax(0,1fr)_344px] items-start gap-4 max-[1360px]:grid-cols-1"
        aria-busy={remote.refreshing || undefined}
      >
        <TelemetryListCard
          views={views}
          summary={summary}
          storedTotal={storedTotal}
          status={remote.status}
          refreshing={remote.refreshing}
          onRefresh={remote.reload}
          onView={openView}
        />
        {ready ? (
          <TelemetryDistribution summary={summary} />
        ) : loading ? (
          <div className="flex flex-col gap-4">
            <Skeleton className="h-32" />
            <Skeleton className="h-32" />
            <Skeleton className="h-48" />
          </div>
        ) : null}
      </div>
      <TelemetryEventSheet
        event={viewing}
        storedTotal={storedTotal}
        onClose={() => setViewingId(null)}
      />
    </>
  );
}
