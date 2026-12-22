/**
 * @file 官方源同步四态
 * @desc 研发标准 §6.2：布局 + Badge 语义点，2×2。当前态用边框与「当前」文本标明，不只靠颜色。
 *   字号按 §13.2 用 text-xs（12/16），不用原型的 11.5px。文案是四态的固定含义，版本号由调用方写在卡内说明里
 * @author TraeCode
 */
import { Badge } from '@/components/ui/badge';
import type { DriftKind } from '@/lib/desktop-view';
import type { Tone } from '@/lib/status';
import { cn } from '@/lib/utils';

const STEPS: { kind: DriftKind; tone: Tone; label: string; desc: string }[] = [
  { kind: 'ok', tone: 'ok', label: '一致', desc: '下发与锚定相同' },
  { kind: 'ahead', tone: 'warn', label: '桌面先发', desc: '下发高于锚定，装配包待跟进' },
  { kind: 'behind', tone: 'danger', label: '装配包先发', desc: '锚定高于下发，新装终端可能卡住' },
  { kind: 'unknown', tone: 'neutral', label: '无法判定', desc: '缺当前下发或锚定信息' },
];

export function DriftScale({ value }: { value: DriftKind }) {
  return (
    <div className="grid grid-cols-2 gap-2" role="list" aria-label="当前下发与适配锚的四种关系">
      {STEPS.map((step) => {
        const current = step.kind === value;
        return (
          <div
            key={step.kind}
            role="listitem"
            aria-current={current ? 'true' : undefined}
            className={cn(
              'rounded-md border px-2.5 py-2',
              current ? 'border-foreground bg-card' : 'border-border bg-muted/35',
            )}
          >
            <b
              className={cn(
                'flex items-center gap-1.5 text-xs font-semibold',
                current ? 'text-foreground' : 'text-muted-foreground',
              )}
            >
              {current ? <span className="sr-only">当前：</span> : null}
              <Badge variant={step.tone}>{step.label}</Badge>
            </b>
            <span className="mt-0.5 block text-xs text-muted-foreground">{step.desc}</span>
          </div>
        );
      })}
    </div>
  );
}

export function driftWord(kind: DriftKind): { label: string; tone: Tone } {
  const step = STEPS.find((item) => item.kind === kind);
  return step ? { label: step.label, tone: step.tone } : { label: '无法判定', tone: 'neutral' };
}
