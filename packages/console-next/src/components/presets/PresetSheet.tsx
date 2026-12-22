/**
 * @file 专家详情
 * @desc 居中阅读窗：页头承载标识与列表态摘要；通栏仅告警、简介与横排页签；完整属性在版本页。
 * @author TraeCode
 */
import { useEffect, useMemo, useRef, useState } from 'react';

import { PresetSheetCapability } from '@/components/presets/preset-sheet/PresetSheetCapability';
import { PresetSheetContextBar } from '@/components/presets/preset-sheet/PresetSheetContextBar';
import { PresetSheetPersona } from '@/components/presets/preset-sheet/PresetSheetPersona';
import { PresetSheetVersions } from '@/components/presets/preset-sheet/PresetSheetVersions';
import { type PresetDetailSection } from '@/components/presets/preset-sheet/nav';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  getPresetGrants,
  getPresetVersionDetail,
  type PresetVersionDetail,
} from '@/contracts/catalog';
import { useRetainedValue } from '@/hooks/useRetainedValue';
import { useRemoteData } from '@/hooks/useRemoteData';
import { presetDetailVersion, type PresetRow } from '@/lib/catalog-view';
import { formatActivityTime } from '@/lib/format';
import { PRESET_STATUS } from '@/lib/status';

function PresetGrantedAccounts({ presetId, refreshKey }: { presetId: string; refreshKey: number }) {
  const remote = useRemoteData(
    (signal) => getPresetGrants(presetId, signal).then((grants) => grants.accountIds.length),
    [presetId, refreshKey],
  );

  if (remote.status === 'loading' && remote.data === undefined) {
    return <span className="text-muted-foreground">—</span>;
  }
  if (remote.status === 'error' || remote.status === 'forbidden') {
    return (
      <span className="inline-flex items-center gap-2">
        <span className="text-muted-foreground">加载失败</span>
        <Button variant="outline" size="xs" onClick={() => remote.reload()}>
          重试
        </Button>
      </span>
    );
  }

  const count = remote.data ?? 0;
  return <span>{`${count} 个账号`}</span>;
}

function initialSection(hasPersona: boolean): PresetDetailSection {
  return hasPersona ? 'persona' : 'capability';
}

export function PresetSheet({
  row,
  grantRefreshKey = 0,
  onClose,
}: {
  row: PresetRow | null;
  grantRefreshKey?: number;
  onClose: () => void;
}) {
  const shown = useRetainedValue(row);
  const defaultVersion = shown ? presetDetailVersion(shown) : null;
  const [selectedVersion, setSelectedVersion] = useState<string | null>(null);
  const [section, setSection] = useState<PresetDetailSection>('capability');
  const lastPresetIdRef = useRef<string | null>(null);
  const lastVersionRef = useRef<string | null>(null);
  /** 版本详情请求所用专家 id；换条目当帧与当前 presetId 不等则只用默认版本发请求 */
  const detailRequestPresetIdRef = useRef<string | null>(null);

  useEffect(() => {
    setSelectedVersion(defaultVersion?.version ?? null);
  }, [shown?.preset.presetId, defaultVersion?.version]);

  const presetId = shown?.preset.presetId ?? null;
  const detailEntityChanged = presetId !== null && presetId !== detailRequestPresetIdRef.current;
  if (presetId !== detailRequestPresetIdRef.current) {
    detailRequestPresetIdRef.current = presetId;
    if (selectedVersion !== null) {
      setSelectedVersion(null);
    }
  }

  const versionToLoad = detailEntityChanged
    ? (defaultVersion?.version ?? null)
    : (selectedVersion ?? defaultVersion?.version ?? null);

  const remote = useRemoteData(
    (signal) =>
      shown && versionToLoad
        ? getPresetVersionDetail(shown.preset.presetId, versionToLoad, signal)
        : Promise.resolve(null),
    [shown?.preset.presetId, versionToLoad],
  );

  const detail = useMemo(() => {
    const data = remote.data;
    if (!data || !shown) return undefined;
    if (data.presetId !== shown.preset.presetId) return undefined;
    if (data.version === versionToLoad) return data;
    if (remote.refreshing) return data;
    return undefined;
  }, [remote.data, remote.refreshing, shown, versionToLoad]);

  if (!row) {
    if (lastPresetIdRef.current !== null) {
      lastPresetIdRef.current = null;
      lastVersionRef.current = null;
    }
  } else if (shown && detail) {
    const presetId = shown.preset.presetId;
    const version = detail.version;
    if (lastPresetIdRef.current !== presetId) {
      lastPresetIdRef.current = presetId;
      lastVersionRef.current = version;
      const next = initialSection(Boolean(detail.persona));
      if (section !== next) setSection(next);
    } else if (lastVersionRef.current !== version) {
      lastVersionRef.current = version;
      if (section === 'persona' && !detail.persona) setSection('capability');
    }
  }

  const title = detail?.name ?? shown?.preset.profile?.name ?? shown?.preset.presetId ?? '';
  const versionOptions = [...(shown?.preset.versions ?? [])].sort(
    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
  );
  const headerVersion = versionToLoad
    ? versionOptions.find((v) => v.version === versionToLoad)
    : undefined;
  const headerStatus = shown ? (PRESET_STATUS[shown.bucket] ?? PRESET_STATUS.draft!) : undefined;
  const headerSubmitter =
    headerVersion?.submittedBy && headerVersion.submittedBy.trim().length > 0
      ? headerVersion.submittedBy
      : '机器通道';

  const loadFailed = (remote.status === 'error' || remote.status === 'forbidden') && !detail;
  const showSkeleton = remote.status === 'loading' && !detail;

  return (
    <Dialog open={row !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent size="reader">
        <header className="flex shrink-0 items-center gap-3 border-b px-4 py-3 pr-14">
          <div className="min-w-0 flex-1">
            <DialogTitle className="truncate">{title}</DialogTitle>
            <DialogDescription className="sr-only">
              {shown?.preset.presetId ?? ''}
            </DialogDescription>
            {shown && versionToLoad && headerVersion ? (
              <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                <span className="truncate font-mono text-xs text-muted-foreground">
                  {shown.preset.presetId}
                </span>
                {headerStatus ? (
                  <Badge variant={headerStatus.tone}>{headerStatus.label}</Badge>
                ) : null}
                <span>{headerSubmitter}</span>
                <span className="font-mono text-xs text-muted-foreground">
                  {formatActivityTime(headerVersion.createdAt)}
                </span>
              </p>
            ) : null}
          </div>
          {shown && versionToLoad ? (
            <Select value={versionToLoad} onValueChange={setSelectedVersion}>
              <SelectTrigger className="w-[260px] max-w-full self-center" aria-label="切换版本">
                <SelectValue placeholder="选择版本" />
              </SelectTrigger>
              <SelectContent>
                {versionOptions.map((version) => (
                  <SelectItem key={version.version} value={version.version}>
                    {version.version} · {PRESET_STATUS[version.status]?.label ?? version.status}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
        </header>

        {shown ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {detail ? (
              <PresetSheetContextBar
                section={section}
                onSectionChange={setSection}
                detail={detail}
              />
            ) : (
              <Skeleton className="mx-4 my-3 h-52 shrink-0" />
            )}

            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
              {showSkeleton ? (
                <DetailSkeleton />
              ) : loadFailed ? (
                <LoadFailedPanel onRetry={() => remote.reload()} />
              ) : detail ? (
                <PresetSheetRightPanel
                  section={section}
                  row={shown}
                  detail={detail}
                  grantRefreshKey={grantRefreshKey}
                  onSelectVersion={setSelectedVersion}
                />
              ) : null}
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function DetailSkeleton() {
  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <Skeleton className="h-48 w-full max-w-xl" />
    </div>
  );
}

function LoadFailedPanel({ onRetry }: { onRetry: () => void }) {
  return (
    <p className="p-6 text-sm text-muted-foreground">
      加载失败
      <Button variant="outline" size="xs" className="ml-2" onClick={onRetry}>
        重试
      </Button>
    </p>
  );
}

function PresetSheetRightPanel({
  section,
  row,
  detail,
  grantRefreshKey,
  onSelectVersion,
}: {
  section: PresetDetailSection;
  row: PresetRow;
  detail: PresetVersionDetail;
  grantRefreshKey: number;
  onSelectVersion: (version: string) => void;
}) {
  const grantsSlot = (
    <PresetGrantedAccounts
      key={row.preset.presetId}
      presetId={row.preset.presetId}
      refreshKey={grantRefreshKey}
    />
  );

  return (
    <div className="mx-4 mb-3 flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border bg-card">
      {section === 'capability' ? (
        <PresetSheetCapability detail={detail} />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {section === 'persona' ? <PresetSheetPersona detail={detail} /> : null}
          {section === 'versions' ? (
            <PresetSheetVersions
              row={row}
              preset={row.preset}
              detail={detail}
              grantsSlot={grantsSlot}
              onSelectVersion={onSelectVersion}
            />
          ) : null}
        </div>
      )}
    </div>
  );
}
