/**
 * @file 专家详情通栏
 * @desc 告警与专家简介在页签上方；状态、提交人与时间已上移至页头。分区切换为横排，不画通栏底边。
 * @author TraeCode
 */
import { PRESET_DETAIL_NAV, type PresetDetailSection } from '@/components/presets/preset-sheet/nav';
import { Alert, AlertBody, AlertDescription, AlertTitle } from '@/components/ui/alert';
import type { PresetVersionDetail } from '@/contracts/catalog';
import { cn } from '@/lib/utils';

export function PresetSheetContextBar({
  section,
  onSectionChange,
  detail,
}: {
  section: PresetDetailSection;
  onSectionChange: (section: PresetDetailSection) => void;
  detail: PresetVersionDetail;
}) {
  const hasIntro = Boolean(detail.description);
  const hasAlert = detail.declaration === 'unreadable';

  return (
    <div className="shrink-0 px-4 pt-3 pb-3">
      {hasAlert ? (
        <Alert variant="danger" className="mb-2">
          <AlertBody>
            <AlertTitle>该版本声明无法读取</AlertTitle>
            <AlertDescription>patch 未解析出专家声明；技能与工具仍按包体投影。</AlertDescription>
          </AlertBody>
        </Alert>
      ) : null}
      {hasIntro ? (
        <div className="rounded-md bg-muted/40 px-3 py-2">
          <p className="text-xs font-medium text-muted-foreground">专家简介</p>
          <p className="mt-1 text-sm leading-5 whitespace-pre-wrap text-foreground">
            {detail.description}
          </p>
        </div>
      ) : null}
      <nav
        className={cn('flex gap-1', hasIntro || hasAlert ? 'mt-3' : undefined)}
        aria-label="详情切换"
      >
        {PRESET_DETAIL_NAV.map((item) => {
          const active = section === item.value;
          const Icon = item.icon;
          return (
            <button
              key={item.value}
              type="button"
              className={cn(
                'flex h-9 items-center gap-2 rounded-md px-3 text-sm',
                active
                  ? 'bg-secondary text-foreground'
                  : 'text-muted-foreground hover:bg-accent hover:text-foreground',
              )}
              aria-current={active ? 'true' : undefined}
              onClick={() => onSectionChange(item.value)}
            >
              <Icon aria-hidden="true" className="size-4 shrink-0" />
              {item.label}
            </button>
          );
        })}
      </nav>
    </div>
  );
}
