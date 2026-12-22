/**
 * @file 专家详情版本属性
 * @desc 版本页定义列表。短事实与标识各占一行，标识不从字符中间折断。
 * @author TraeCode
 */
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';

import { CopyableText } from '@/components/common/CopyableText';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { UnauthorizedError } from '@/api';
import { downloadPresetVersionBundle, type PresetVersionDetail } from '@/contracts/catalog';
import { presetGrantsVisible, type PresetRow } from '@/lib/catalog-view';
import { formatActivityTime } from '@/lib/format';
import { PRESET_STATUS } from '@/lib/status';

function FactRow({ label, value }: { label: string; value: ReactNode }) {
  const empty = value === null || value === undefined || value === '';
  return (
    <div className="grid grid-cols-[118px_minmax(0,1fr)] items-baseline gap-x-3 border-b py-2 last:border-b-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0 overflow-x-auto text-sm whitespace-nowrap">{empty ? '—' : value}</dd>
    </div>
  );
}

export function PresetSheetAttrGrid({
  row,
  detail,
  grantsSlot,
}: {
  row: PresetRow;
  detail: PresetVersionDetail;
  grantsSlot?: ReactNode;
}) {
  const [bundleDownloading, setBundleDownloading] = useState(false);
  const word = PRESET_STATUS[row.bucket] ?? PRESET_STATUS.draft!;
  const runtimeCount = detail.plugins.filter((p) => p.origin === 'runtime').length;
  const bundledCount = detail.plugins.filter((p) => p.origin === 'bundled').length;
  const showGrants = presetGrantsVisible(row.bucket, row.preset.presetId);
  const parentId = detail.parentVersionId?.trim();
  const bundlePath = detail.bundlePath;

  async function onBundleDownload() {
    if (!bundlePath || bundleDownloading) return;
    setBundleDownloading(true);
    try {
      await downloadPresetVersionBundle(row.preset.presetId, detail.version);
    } catch (error) {
      if (error instanceof UnauthorizedError) return;
      toast.error(error instanceof Error ? error.message : '下载失败');
    } finally {
      setBundleDownloading(false);
    }
  }

  return (
    <dl>
      <FactRow label="状态" value={<Badge variant={word.tone}>{word.label}</Badge>} />
      <FactRow
        label="当前版本"
        value={row.current?.version ? <CopyableText value={row.current.version} mono /> : null}
      />
      <FactRow
        label="草稿版本"
        value={row.draft?.version ? <CopyableText value={row.draft.version} mono /> : null}
      />
      <FactRow label="版本数" value={String(row.preset.versions.length)} />
      <FactRow label="最近更新" value={formatActivityTime(row.updatedAt)} />
      <FactRow label="包体大小" value={`${detail.size} 字节`} />
      <FactRow
        label="包路径"
        value={
          bundlePath ? (
            <span className="inline-flex items-center gap-2">
              <CopyableText value={bundlePath} mono />
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={bundleDownloading}
                onClick={() => {
                  void onBundleDownload();
                }}
              >
                下载
              </Button>
            </span>
          ) : (
            ''
          )
        }
      />
      <FactRow label="插件" value={`官方 ${runtimeCount} / 包内 ${bundledCount}`} />
      <FactRow label="包内技能" value={String(detail.skills.length)} />
      <FactRow label="包内工具" value={String(detail.tools.length)} />
      <FactRow label="标识" value={<CopyableText value={row.preset.presetId} mono />} />
      <FactRow label="指纹" value={<CopyableText value={detail.sha256} mono />} />
      {parentId ? (
        <FactRow label="父版本 id" value={<CopyableText value={parentId} mono />} />
      ) : null}
      {showGrants ? <FactRow label="已授权" value={grantsSlot ?? null} /> : null}
    </dl>
  );
}
