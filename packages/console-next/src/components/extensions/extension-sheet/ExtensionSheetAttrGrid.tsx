/**
 * @file 扩展详情版本属性
 * @desc 版本页的定义列表。短事实与标识各占一行，标识不从字符中间折断。技能不列兼容、桌面锚、关联包。
 * @author TraeCode
 */
import type { ReactNode } from 'react';

import { CopyableText } from '@/components/common/CopyableText';
import { Badge } from '@/components/ui/badge';
import { compatAttrText, compatIncompatible } from '@/components/extensions/extension-sheet/compat';
import type { Extension, ExtensionDetailVersion } from '@/contracts/catalog';
import { extensionSource } from '@/lib/catalog-view';
import { formatActivityTime, formatBytes } from '@/lib/format';
import { EXTENSION_VERSION_STATUS } from '@/lib/status';
import { cn } from '@/lib/utils';

function FactRow({ label, value, danger }: { label: string; value: ReactNode; danger?: boolean }) {
  const empty = value === null || value === undefined || value === '';
  return (
    <div className="grid grid-cols-[118px_minmax(0,1fr)] items-baseline gap-x-3 border-b py-2 last:border-b-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          'min-w-0 overflow-x-auto text-sm whitespace-nowrap',
          danger ? 'text-danger' : undefined,
        )}
      >
        {empty ? '—' : value}
      </dd>
    </div>
  );
}

function siblingValue(packages: string[] | null | undefined): ReactNode {
  const names = packages?.filter((name) => name.length > 0) ?? [];
  if (names.length === 0) return '无';
  return (
    <ul className="flex flex-col gap-1">
      {names.map((name) => (
        <li key={name} className="font-mono text-xs whitespace-nowrap">
          {name}
        </li>
      ))}
    </ul>
  );
}

export function ExtensionSheetAttrGrid({
  extension,
  version,
}: {
  extension: Extension;
  version: ExtensionDetailVersion;
}) {
  const status = EXTENSION_VERSION_STATUS[version.status];
  const compatText = compatAttrText(version);
  const license = version.license ? (
    <span className="font-mono text-xs">{version.license}</span>
  ) : (
    <Badge variant="warn">缺失</Badge>
  );

  return (
    <dl>
      <FactRow label="状态" value={<Badge variant={status.tone}>{status.label}</Badge>} />
      <FactRow label="提交人" value={version.submittedBy?.displayName ?? '账号已删除'} />
      <FactRow label="来源" value={extensionSource(version)} />
      <FactRow label="许可证" value={license} />
      <FactRow label="提交时间" value={formatActivityTime(version.createdAt)} />
      <FactRow label="体积" value={formatBytes(version.size)} />
      {extension.type === 'plugin' ? (
        <>
          <FactRow label="兼容" value={compatText} danger={compatIncompatible(version)} />
          <FactRow
            label="桌面锚"
            value={
              version.compatibilityCheck === undefined ? null : version.compatibilityCheck
                  .anchor ? (
                <span className="font-mono text-xs">{version.compatibilityCheck.anchor}</span>
              ) : null
            }
          />
          <FactRow label="关联包" value={siblingValue(version.siblingPackages)} />
        </>
      ) : null}
      <FactRow label="指纹" value={<CopyableText value={version.sha256} mono />} />
      <FactRow label="标识" value={<CopyableText value={extension.name} mono />} />
      <FactRow label="扩展 ID" value={<CopyableText value={extension.id} mono />} />
    </dl>
  );
}
