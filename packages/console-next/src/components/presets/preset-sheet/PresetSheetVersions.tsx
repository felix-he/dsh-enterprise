/**
 * @file 专家详情版本页签
 * @desc 当前版本的属性列表在上，版本链在下；点选版本等同头部切换。
 * @author TraeCode
 */
import type { ReactNode } from 'react';

import { Timeline } from '@/components/common/Timeline';
import { PresetSheetAttrGrid } from '@/components/presets/preset-sheet/PresetSheetAttrGrid';
import type { Preset, PresetVersionDetail } from '@/contracts/catalog';
import type { PresetRow } from '@/lib/catalog-view';
import { formatActivityTime } from '@/lib/format';
import { PRESET_STATUS, type Tone } from '@/lib/status';

const VERSION_TONE: Record<string, Tone> = {
  draft: 'warn',
  published: 'ok',
};

export function PresetSheetVersions({
  row,
  preset,
  detail,
  grantsSlot,
  onSelectVersion,
}: {
  row: PresetRow;
  preset: Preset;
  detail: PresetVersionDetail;
  grantsSlot?: ReactNode;
  onSelectVersion: (version: string) => void;
}) {
  const versions = [...preset.versions].sort(
    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
  );

  return (
    <div className="flex flex-col gap-6">
      <PresetSheetAttrGrid row={row} detail={detail} grantsSlot={grantsSlot} />
      <div>
        <p className="mb-2 text-xs text-muted-foreground">版本链</p>
        <Timeline
          items={versions.map((version) => ({
            key: version.version,
            title: `${version.version} · ${PRESET_STATUS[version.status]?.label ?? version.status}`,
            meta: [formatActivityTime(version.createdAt), version.submittedBy ?? '机器通道'].join(
              ' · ',
            ),
            tone: VERSION_TONE[version.status] ?? 'neutral',
            mono: true,
            onClick:
              version.version !== detail.version
                ? () => onSelectVersion(version.version)
                : undefined,
          }))}
        />
      </div>
    </div>
  );
}
