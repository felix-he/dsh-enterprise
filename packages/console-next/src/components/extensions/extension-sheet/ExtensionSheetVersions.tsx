/**
 * @file 扩展详情版本区
 * @desc 当前版本的属性列表在上，版本链在下。点选非当前版本等同头部切换。
 * @author TraeCode
 */
import { Timeline } from '@/components/common/Timeline';
import { ExtensionSheetAttrGrid } from '@/components/extensions/extension-sheet/ExtensionSheetAttrGrid';
import type { ExtensionDetail, ExtensionDetailVersion } from '@/contracts/catalog';
import { formatActivityTime, formatBytes } from '@/lib/format';
import { EXTENSION_VERSION_STATUS, type Tone } from '@/lib/status';

const VERSION_TONE: Record<ExtensionDetailVersion['status'], Tone> = {
  draft: 'warn',
  published: 'ok',
  unpublished: 'danger',
};

function shaShort(sha256: string): string {
  return sha256.length > 24 ? `${sha256.slice(0, 12)}…${sha256.slice(-8)}` : sha256;
}

export function ExtensionSheetVersions({
  detail,
  version,
  onSelectVersion,
}: {
  detail: ExtensionDetail;
  version: ExtensionDetailVersion;
  onSelectVersion: (version: string) => void;
}) {
  const versions = [...detail.versions].sort(
    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
  );

  return (
    <div className="flex flex-col gap-6">
      <ExtensionSheetAttrGrid extension={detail} version={version} />
      <div>
        <p className="mb-2 text-xs text-muted-foreground">版本链</p>
        <Timeline
          items={versions.map((item) => ({
            key: item.version,
            title: `${item.version} · ${EXTENSION_VERSION_STATUS[item.status].label}`,
            meta: [
              formatActivityTime(item.createdAt),
              item.submittedBy?.displayName ?? '账号已删除',
              formatBytes(item.size),
              shaShort(item.sha256),
            ].join(' · '),
            tone: VERSION_TONE[item.status],
            mono: true,
            onClick:
              item.version !== version.version ? () => onSelectVersion(item.version) : undefined,
          }))}
        />
      </div>
    </div>
  );
}
