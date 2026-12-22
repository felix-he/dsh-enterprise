/**
 * @file 遥测摘要卡
 * @desc 原型 index.html「遥测」：最近 200 条内的上报数、警告与错误数、桌面版本数（三列统计；
 *   原型为涉及设备数，上报不含设备标识，改为可推导的版本数），
 *   下列最新 3 条警告 / 错误（事件码、事件时间、桌面版本）。统计值 16/22 600（原型 18/24 不在六档内，取 text-title）
 * @author TraeCode
 */
import { ActivityIcon } from 'lucide-react';

import { EmptyState } from '@/components/common/EmptyState';
import { StatePanel } from '@/components/common/StatePanel';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { formatCount, formatEventTime } from '@/lib/format';
import { summarizeTelemetry, type TelemetryView } from '@/lib/telemetry';
import { TELEMETRY_LEVEL, TONE_DOT_CLASS } from '@/lib/status';
import { cn } from '@/lib/utils';

const RECENT_ROWS = 3;

function Stat({ value, label, warn }: { value: number; label: string; warn?: boolean }) {
  return (
    <div className="border-r px-4 py-3 last:border-r-0">
      <div className={cn('text-title font-semibold tabular-nums', warn && 'text-warn')}>
        {formatCount(value)}
      </div>
      <div className="mt-0.5 text-xs text-muted-foreground">{label}</div>
    </div>
  );
}

export function TelemetryDigestCard({
  events,
  onRetry,
}: {
  events: TelemetryView[] | null;
  onRetry: () => void;
}) {
  const summary = events ? summarizeTelemetry(events) : null;
  const abnormal = events?.filter((e) => e.level !== 'info').slice(0, RECENT_ROWS) ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>遥测</h2>
        </CardTitle>
        <CardDescription>最近 200 条内的警告与错误</CardDescription>
      </CardHeader>
      {events === null || summary === null ? (
        <StatePanel
          tone="danger"
          title="加载失败"
          desc="遥测事件没有返回，请重试；持续出现请提供请求时间。"
          actions={
            <Button variant="outline" size="sm" onClick={onRetry}>
              重试
            </Button>
          }
        />
      ) : summary.total === 0 ? (
        <EmptyState
          icon={ActivityIcon}
          title="还没有遥测上报"
          desc="桌面客户端上报事件后会出现在这里。"
        />
      ) : (
        <>
          <div className="grid grid-cols-3 border-b">
            <Stat value={summary.total} label="最近上报" />
            <Stat
              value={summary.levels.warn + summary.levels.error}
              label="警告 / 错误"
              warn={summary.levels.warn + summary.levels.error > 0}
            />
            <Stat value={summary.versions} label="桌面版本" />
          </div>
          {abnormal.length === 0 ? (
            <p className="px-4 py-3 text-xs text-muted-foreground">最近 200 条内没有警告与错误。</p>
          ) : (
            <ul>
              {abnormal.map((event, index) => (
                <li
                  key={`${event.at}-${index}`}
                  className="flex items-center gap-2 border-b px-4 py-2 text-xs last:border-b-0"
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'size-1.5 shrink-0 rounded-full',
                      TONE_DOT_CLASS[TELEMETRY_LEVEL[event.level].tone],
                    )}
                  />
                  <span className="sr-only">{TELEMETRY_LEVEL[event.level].label}</span>
                  <span className="truncate font-mono" title={event.code}>
                    {event.code}
                  </span>
                  <span className="ml-auto font-mono whitespace-nowrap text-muted-foreground">
                    {formatEventTime(event.at)}
                  </span>
                  <span className="w-10 shrink-0 text-right font-mono text-muted-foreground">
                    {event.version ?? '—'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Card>
  );
}
