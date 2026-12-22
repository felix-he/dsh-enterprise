/**
 * @file 扩展详情文档头
 * @desc 告警与说明在各分区都保留；状态与提交人摘要已上移至详情窗页头。分区切换为横排，
 *   页签不画通栏底边，和下面的阅读卡片边框隔开。完整属性在版本页。不兼容会挡住上架，插件在头上另有告警。
 * @author TraeCode
 */
import {
  EXTENSION_PLUGIN_NAV,
  EXTENSION_SKILL_NAV,
  type ExtensionDetailSection,
} from '@/components/extensions/extension-sheet/nav';
import { Alert, AlertBody, AlertDescription, AlertTitle } from '@/components/ui/alert';
import type { Extension, ExtensionDetail, ExtensionDetailVersion } from '@/contracts/catalog';
import { cn } from '@/lib/utils';

function earliestVersion(versions: ExtensionDetailVersion[]): ExtensionDetailVersion | undefined {
  let best: ExtensionDetailVersion | undefined;
  for (const v of versions) {
    if (!best || Date.parse(v.createdAt) < Date.parse(best.createdAt)) best = v;
  }
  return best;
}

export function ExtensionSheetContextBar({
  section,
  onSectionChange,
  extension,
  detail,
  version,
  reviewPending = false,
}: {
  section: ExtensionDetailSection;
  onSectionChange: (section: ExtensionDetailSection) => void;
  extension: Extension;
  detail: ExtensionDetail;
  version: ExtensionDetailVersion;
  reviewPending?: boolean;
}) {
  const nav = extension.type === 'plugin' ? EXTENSION_PLUGIN_NAV : EXTENSION_SKILL_NAV;
  const hasIntro = Boolean(detail.description?.trim());
  const violationCount = version.violations?.length ?? 0;
  const showViolationAlert =
    !reviewPending && extension.type === 'plugin' && version.scan === 'violations';
  const showUnpackAlert =
    !reviewPending && extension.type === 'plugin' && version.scan === 'unpack_failed';
  const showCompatAlert =
    !reviewPending &&
    extension.type === 'plugin' &&
    version.compatibilityCheck?.satisfied === false;
  const first = earliestVersion(detail.versions);
  const firstSubmitter = first?.submittedBy?.id?.trim();
  const currentSubmitter = version.submittedBy?.id?.trim();
  const showSubmitterAlert =
    firstSubmitter &&
    currentSubmitter &&
    firstSubmitter !== currentSubmitter &&
    first?.submittedBy &&
    version.submittedBy;
  const hasAlert = showViolationAlert || showUnpackAlert || showCompatAlert || showSubmitterAlert;

  return (
    <div className="shrink-0 px-4 pt-3 pb-3">
      {showViolationAlert ? (
        <Alert variant="danger" className="mb-2">
          <AlertBody>
            <AlertTitle>红线扫描未通过（{violationCount} 项）</AlertTitle>
            <AlertDescription>这些凭据或运行时状态文件会阻止上架。</AlertDescription>
          </AlertBody>
        </Alert>
      ) : null}
      {showUnpackAlert ? (
        <Alert variant="warn" className="mb-2">
          <AlertBody>
            <AlertTitle>这次没能解包</AlertTitle>
            <AlertDescription>没有扫描结论。上架时若仍无法解包，不会因此拒绝。</AlertDescription>
          </AlertBody>
        </Alert>
      ) : null}
      {showCompatAlert ? (
        <Alert variant="danger" className="mb-2">
          <AlertBody>
            <AlertTitle>与当前桌面锚不兼容</AlertTitle>
            <AlertDescription>
              {`${version.compatibilityCheck?.range ?? '未声明'}，当前桌面锚 ${version.compatibilityCheck?.anchor ?? '—'}`}
            </AlertDescription>
          </AlertBody>
        </Alert>
      ) : null}
      {showSubmitterAlert ? (
        <Alert className="mb-2">
          <AlertBody>
            <AlertTitle>提交人与首版不同</AlertTitle>
            <AlertDescription>
              {`本版本由${version.submittedBy!.displayName}提交，首版由${first.submittedBy!.displayName}提交。`}
            </AlertDescription>
          </AlertBody>
        </Alert>
      ) : null}
      {hasIntro ? (
        <div className="rounded-md bg-muted/40 px-3 py-2">
          <p className="text-xs font-medium text-muted-foreground">说明</p>
          <p className="mt-1 text-sm leading-5 whitespace-pre-wrap text-foreground">
            {detail.description}
          </p>
        </div>
      ) : null}
      <nav
        className={cn('flex gap-1', hasIntro || hasAlert ? 'mt-3' : undefined)}
        aria-label="详情切换"
      >
        {nav.map((item) => {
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
