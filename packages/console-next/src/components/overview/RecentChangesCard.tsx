/**
 * @file 最近变更卡
 * @desc 原型 index.html「最近变更」：由实体时间戳推导（专家与插件提交、装配包登记、桌面当前下发），
 *   不含操作审计。形态照原型 .feed-item：py-2.5 px-4、点 6px 顶距 7、正文 14/20（标识 12 等宽）、时间 12/16 muted
 * @author TraeCode
 */
import { HistoryIcon } from 'lucide-react';

import { EmptyState } from '@/components/common/EmptyState';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { formatActivityTime } from '@/lib/format';
import type { ChangeItem } from '@/lib/governance';
import { TONE_DOT_CLASS } from '@/lib/status';
import { cn } from '@/lib/utils';

export function RecentChangesCard({ changes }: { changes: ChangeItem[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>最近变更</h2>
        </CardTitle>
        <CardDescription>按实体更新时间推导，不含操作审计</CardDescription>
      </CardHeader>
      {changes.length === 0 ? (
        <EmptyState
          icon={HistoryIcon}
          title="还没有变更"
          desc="提交专家或插件、登记装配包后会出现在这里。"
        />
      ) : (
        <ul>
          {changes.map((change) => (
            <li key={change.key} className="flex gap-2.5 border-b px-4 py-2.5 last:border-b-0">
              <span
                aria-hidden="true"
                className={cn(
                  'mt-[7px] size-1.5 shrink-0 rounded-full',
                  TONE_DOT_CLASS[change.tone],
                )}
              />
              <div className="min-w-0">
                <p className="text-sm [overflow-wrap:anywhere]">
                  {change.subject} <span className="font-mono text-xs">{change.target}</span>{' '}
                  {change.action}
                </p>
                <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                  {formatActivityTime(change.at)}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
