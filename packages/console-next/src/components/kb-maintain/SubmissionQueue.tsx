/**
 * @file 待审队列
 * @desc 标题两行、投稿人与时间、建议路径。选中态与文件树一致。
 * @author felix-he
 */
import { Button } from '@/components/ui/button';
import type { KbAdminSubmissionRow } from '@/contracts/kb-maintain';
import { formatActivityTime } from '@/lib/format';
import { cn } from '@/lib/utils';

export interface SubmissionQueueProps {
  rows: KbAdminSubmissionRow[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}

function rowTitle(row: KbAdminSubmissionRow): string {
  const title = row.suggestedTitle?.trim();
  if (title) return title;
  return row.suggestedPath?.trim() || row.id;
}

/**
 * 待审列表
 * @param props 队列行与当前选中
 * @returns 列表或空态
 */
export function SubmissionQueue({ rows, selectedId, onSelect }: SubmissionQueueProps) {
  if (rows.length === 0) {
    return <p className="px-3 py-6 text-sm text-muted-foreground">暂无待审</p>;
  }
  return (
    <div className="flex flex-col gap-0.5 p-2">
      {rows.map((row) => {
        const active = selectedId === row.id;
        const title = rowTitle(row);
        const path = row.suggestedTitle?.trim() ? row.suggestedPath?.trim() : '';
        return (
          <Button
            key={row.id}
            type="button"
            variant="ghost"
            aria-current={active ? 'true' : undefined}
            className={cn(
              'h-auto w-full flex-col items-start justify-start gap-0.5 rounded px-2 py-1.5 text-left font-normal whitespace-normal text-foreground',
              active && 'bg-background font-medium shadow-[inset_3px_0_0_0_var(--primary)]',
            )}
            onClick={() => onSelect(row.id)}
          >
            <span className="line-clamp-2 w-full text-sm">{title}</span>
            <span className="w-full truncate text-xs font-normal text-muted-foreground">
              {row.submitterUsername ?? '—'} · {formatActivityTime(row.createdAt)}
            </span>
            {path ? (
              <span className="w-full truncate font-mono text-xs font-normal text-muted-foreground">
                {path}
              </span>
            ) : null}
          </Button>
        );
      })}
    </div>
  );
}
