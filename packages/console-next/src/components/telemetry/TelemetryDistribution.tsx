/**
 * @file 遥测分布侧栏
 * @desc 原型 telemetry.html 右栏三卡：级别分布、版本分布（BarList）与事件码排行（ListItem，按出现次数，
 *   点与计数徽标取组内最高级别）。口径为已拉取的最近 200 条
 * @author TraeCode
 */
import type { ReactNode } from 'react';

import { BarList } from '@/components/common/BarList';
import { ListItem } from '@/components/common/ListItem';
import { Badge } from '@/components/ui/badge';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { formatActivityTime, formatCount } from '@/lib/format';
import { TELEMETRY_LEVEL, type Tone } from '@/lib/status';
import type { TelemetrySummary } from '@/lib/telemetry';

const TOP_EVENTS = 8;

function SideCard({ title, sub, children }: { title: string; sub: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>{title}</h2>
        </CardTitle>
        <CardDescription>{sub}</CardDescription>
      </CardHeader>
      {children}
    </Card>
  );
}

function barTone(tone: Tone): 'neutral' | 'warn' | 'danger' {
  return tone === 'warn' || tone === 'danger' ? tone : 'neutral';
}

export function TelemetryDistribution({ summary }: { summary: TelemetrySummary }) {
  const span = summary.span
    ? `${formatActivityTime(summary.span.from)} – ${formatActivityTime(summary.span.to)}`
    : '还没有事件';
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <SideCard title="级别分布" sub={span}>
        <BarList
          items={(['info', 'warn', 'error'] as const).map((level) => ({
            label: TELEMETRY_LEVEL[level].label,
            value: summary.levels[level],
            tone: barTone(TELEMETRY_LEVEL[level].tone),
          }))}
        />
      </SideCard>
      <SideCard title="版本分布" sub={`${summary.versions} 个桌面版本`}>
        {summary.byVersion.length > 0 ? (
          <BarList
            items={summary.byVersion.map((entry) => ({ label: entry.label, value: entry.count }))}
          />
        ) : (
          <p className="px-4 py-3.5 text-xs text-muted-foreground">还没有事件。</p>
        )}
      </SideCard>
      <SideCard title="事件码" sub="按出现次数排序">
        {summary.byEvent.length > 0 ? (
          <ul>
            {summary.byEvent.slice(0, TOP_EVENTS).map((entry) => {
              const level = TELEMETRY_LEVEL[entry.level];
              return (
                <ListItem
                  key={entry.label}
                  tone={level.tone === 'neutral' ? 'ok' : level.tone}
                  title={<span className="font-mono">{entry.label}</span>}
                  desc={`${formatCount(entry.count)} 次 · 最高级别${level.label}`}
                  action={<Badge variant={level.tone}>{formatCount(entry.count)}</Badge>}
                />
              );
            })}
          </ul>
        ) : (
          <p className="px-4 py-3.5 text-xs text-muted-foreground">还没有事件。</p>
        )}
      </SideCard>
    </div>
  );
}
