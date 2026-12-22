/**
 * @file 扩展详情审核区
 * @desc 插件红线扫描结论呈现；空红线与解包失败不写通过或安全。
 * @author TraeCode
 */
import { Skeleton } from '@/components/ui/skeleton';
import type { ExtensionDetailVersion } from '@/contracts/catalog';

const SCAN_NOTE = '扫描不保存。详情里的结论是这次打开时的结果。';

export function ExtensionSheetReview({
  version,
  reviewPending = false,
}: {
  version: ExtensionDetailVersion;
  reviewPending?: boolean;
}) {
  if (reviewPending) {
    return (
      <div className="flex w-full flex-col gap-2">
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-4 w-full" />
      </div>
    );
  }

  const scan = version.scan;

  if (scan === 'violations' && version.violations && version.violations.length > 0) {
    return (
      <div className="flex w-full flex-col gap-3 text-sm">
        <ul className="flex flex-col gap-2">
          {version.violations.map((row) => (
            <li
              key={`${row.path}:${row.rule}`}
              className="flex flex-wrap gap-x-2 font-mono text-xs"
            >
              <span>{row.path}</span>
              <span className="text-muted-foreground">{row.rule}</span>
            </li>
          ))}
        </ul>
        <p className="text-muted-foreground">{SCAN_NOTE}</p>
      </div>
    );
  }

  if (scan === 'unpack_failed') {
    return (
      <div className="flex w-full flex-col gap-2 text-sm">
        <p>这次没能解包，没有扫描结论。上架时若仍无法解包，不会因此拒绝。</p>
        <p className="text-muted-foreground">{SCAN_NOTE}</p>
      </div>
    );
  }

  if (scan === 'clean') {
    return (
      <div className="flex w-full flex-col gap-2 text-sm">
        <p>本次打开已扫描，没有凭据或运行时状态文件。</p>
        <p className="text-muted-foreground">{SCAN_NOTE}</p>
      </div>
    );
  }

  return (
    <div className="flex w-full flex-col gap-2 text-sm">
      <p>这次没有可用的扫描结论。</p>
      <p className="text-muted-foreground">{SCAN_NOTE}</p>
    </div>
  );
}
