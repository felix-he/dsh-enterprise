/**
 * @file 分布条列表
 * @desc 研发标准 §6.2：Progress 原语逐行组合的横向分布（不用图表库）。形态照原型 .bar-list / .bar-item：
 *   三列 68px 标签 + 轨道 + 36px 计数，行距 10，py-3.5 px-4，12/16；条长按列表内最大值归一，
 *   tone 取 neutral / warn / danger。每行以「标签 计数」作为进度条的无障碍名称
 * @author TraeCode
 */
import { Progress } from '@/components/ui/progress';
import { formatCount } from '@/lib/format';

export interface BarItem {
  label: string;
  value: number;
  tone?: 'neutral' | 'warn' | 'danger';
}

export function BarList({ items }: { items: BarItem[] }) {
  const max = Math.max(0, ...items.map((item) => item.value));
  return (
    <ul className="flex flex-col gap-2.5 px-4 py-3.5">
      {items.map((item) => (
        <li
          key={item.label}
          className="grid grid-cols-[68px_minmax(0,1fr)_36px] items-center gap-2 text-xs"
        >
          <span className="truncate text-muted-foreground" title={item.label}>
            {item.label}
          </span>
          <Progress
            value={max > 0 ? (item.value / max) * 100 : 0}
            tone={item.tone ?? 'neutral'}
            aria-label={`${item.label} ${item.value}`}
          />
          <span className="text-right text-muted-foreground tabular-nums">
            {formatCount(item.value)}
          </span>
        </li>
      ))}
    </ul>
  );
}
