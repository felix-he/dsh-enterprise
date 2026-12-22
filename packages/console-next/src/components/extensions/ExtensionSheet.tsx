/**
 * @file 插件与技能治理详情
 * @desc 列表 Extension 即时渲染壳；详情与单版本 review 分路请求，审核区按需解包。
 * @author TraeCode
 */
import { useEffect, useMemo, useRef, useState } from 'react';

import { ExtensionSheetCapability } from '@/components/extensions/extension-sheet/ExtensionSheetCapability';
import { ExtensionSheetContextBar } from '@/components/extensions/extension-sheet/ExtensionSheetContextBar';
import { ExtensionSheetReview } from '@/components/extensions/extension-sheet/ExtensionSheetReview';
import { ExtensionSheetSkillBody } from '@/components/extensions/extension-sheet/ExtensionSheetSkillBody';
import { ExtensionSheetVersions } from '@/components/extensions/extension-sheet/ExtensionSheetVersions';
import type { ExtensionDetailSection } from '@/components/extensions/extension-sheet/nav';
import {
  mergeVersionReview,
  versionHasReviewPayload,
} from '@/components/extensions/extension-sheet/merge-version-review';
import {
  defaultExtensionSection,
  sectionValidForType,
} from '@/components/extensions/extension-sheet/section';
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
import type { Extension, ExtensionDetail, ExtensionDetailVersion } from '@/contracts/catalog';
import { getExtension, getExtensionVersionReview } from '@/contracts/catalog';
import { useRemoteData } from '@/hooks/useRemoteData';
import { useRetainedValue } from '@/hooks/useRetainedValue';
import { formatActivityTime } from '@/lib/format';
import { EXTENSION_VERSION_STATUS } from '@/lib/status';
import { extensionDisplayName } from '@/lib/catalog-view';
import { cn } from '@/lib/utils';

function latestVersion(versions: ExtensionDetailVersion[]): ExtensionDetailVersion | undefined {
  let best: ExtensionDetailVersion | undefined;
  for (const v of versions) {
    if (!best || Date.parse(v.createdAt) > Date.parse(best.createdAt)) best = v;
  }
  return best;
}

function shellDetailFromList(extension: Extension): ExtensionDetail {
  return {
    ...extension,
    versions: extension.versions.map((v) => ({ ...v, downloadUrl: null })),
  };
}

export function ExtensionSheet({
  extension,
  onClose,
  onUnpublishVersion,
}: {
  extension: Extension | null;
  onClose: () => void;
  onUnpublishVersion: (extension: Extension, version: string) => void;
}) {
  const shown = useRetainedValue(extension);
  const [selectedVersion, setSelectedVersion] = useState<string | null>(null);
  const [section, setSection] = useState<ExtensionDetailSection>('capability');
  const lastExtensionIdRef = useRef<string | null>(null);
  /** 详情请求所用实体 id；换条目当帧与 shown.id 不等则视为刚切换，请求版本只用默认版本 */
  const detailRequestEntityIdRef = useRef<string | null>(null);
  const sectionTouchedRef = useRef(false);
  const prevReviewPendingRef = useRef(true);
  const allowReviewSectionSyncRef = useRef(true);
  const openedVersionKeyRef = useRef<string | null>(null);

  const remote = useRemoteData(
    (signal) => (shown ? getExtension(shown.id, signal) : Promise.resolve(null)),
    [shown?.id],
  );

  const detail = useMemo((): ExtensionDetail | null => {
    if (!shown) return null;
    const fetched = remote.data;
    if (fetched && fetched.id === shown.id) return fetched;
    return shellDetailFromList(shown);
  }, [remote.data, shown]);

  const versionOptions = useMemo(
    () =>
      [...(detail?.versions ?? [])].sort(
        (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
      ),
    [detail?.versions],
  );

  const defaultVersionKey = latestVersion(detail?.versions ?? [])?.version ?? null;

  useEffect(() => {
    setSelectedVersion(defaultVersionKey);
  }, [shown?.id, defaultVersionKey]);

  const entityId = shown?.id ?? null;
  const detailEntityChanged = entityId !== null && entityId !== detailRequestEntityIdRef.current;
  if (entityId !== detailRequestEntityIdRef.current) {
    detailRequestEntityIdRef.current = entityId;
    if (selectedVersion !== null) {
      setSelectedVersion(null);
    }
  }

  const versionKey = detailEntityChanged
    ? defaultVersionKey
    : (selectedVersion ?? defaultVersionKey);

  const reviewRemote = useRemoteData(
    (signal) =>
      shown && versionKey
        ? getExtensionVersionReview(shown.id, versionKey, signal)
        : Promise.resolve(null),
    [shown?.id, versionKey],
  );

  const activeVersionBase = detail?.versions.find((v) => v.version === versionKey);

  const reviewPending = reviewRemote.status === 'loading' || reviewRemote.refreshing;

  const activeVersion = useMemo(() => {
    if (!activeVersionBase || !shown) return undefined;
    return mergeVersionReview(
      activeVersionBase,
      shown.type,
      reviewRemote.data ?? undefined,
      !reviewPending,
    );
  }, [activeVersionBase, shown, reviewRemote.data, reviewPending]);

  useEffect(() => {
    if (!shown?.id) return;
    sectionTouchedRef.current = false;
    allowReviewSectionSyncRef.current = true;
    openedVersionKeyRef.current = null;
    prevReviewPendingRef.current = true;
  }, [shown?.id]);

  useEffect(() => {
    if (!versionKey) return;
    if (openedVersionKeyRef.current === null) {
      openedVersionKeyRef.current = versionKey;
      return;
    }
    if (openedVersionKeyRef.current !== versionKey) {
      allowReviewSectionSyncRef.current = false;
    }
  }, [versionKey]);

  useEffect(() => {
    const wasPending = prevReviewPendingRef.current;
    prevReviewPendingRef.current = reviewPending;
    if (
      !wasPending ||
      reviewPending ||
      !shown ||
      !activeVersion ||
      sectionTouchedRef.current ||
      !allowReviewSectionSyncRef.current
    ) {
      return;
    }
    if (!versionHasReviewPayload(shown.type, activeVersion)) return;
    setSection(defaultExtensionSection(shown.type, activeVersion));
    allowReviewSectionSyncRef.current = false;
  }, [reviewPending, shown, activeVersion]);

  const handleSectionChange = (next: ExtensionDetailSection) => {
    sectionTouchedRef.current = true;
    setSection(next);
  };

  if (!extension) {
    if (lastExtensionIdRef.current !== null) lastExtensionIdRef.current = null;
  } else if (shown && detail && activeVersion) {
    const id = shown.id;
    if (lastExtensionIdRef.current !== id) {
      lastExtensionIdRef.current = id;
      setSection(defaultExtensionSection(shown.type, activeVersion));
    } else if (!sectionValidForType(shown.type, section)) {
      setSection(defaultExtensionSection(shown.type, activeVersion));
    }
  }

  const loadFailed =
    (remote.status === 'error' || remote.status === 'forbidden') && !shown && remote.data === null;

  const headerStatus = activeVersion ? EXTENSION_VERSION_STATUS[activeVersion.status] : undefined;

  return (
    <Dialog open={extension !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent size="reader">
        <header className="flex shrink-0 items-center gap-3 border-b px-4 py-3 pr-14">
          <div className="min-w-0 flex-1">
            <DialogTitle className="truncate">
              {shown ? extensionDisplayName(shown) : ''}
            </DialogTitle>
            <DialogDescription className="sr-only">{shown?.name ?? ''}</DialogDescription>
            {shown && activeVersion ? (
              <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                <span className="truncate font-mono text-xs text-muted-foreground">
                  {shown.name}
                </span>
                {headerStatus ? (
                  <Badge variant={headerStatus.tone}>{headerStatus.label}</Badge>
                ) : null}
                <span>{activeVersion.submittedBy?.displayName ?? '账号已删除'}</span>
                <span className="font-mono text-xs text-muted-foreground">
                  {formatActivityTime(activeVersion.createdAt)}
                </span>
              </p>
            ) : null}
          </div>
          {shown && versionKey ? (
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Select value={versionKey} onValueChange={setSelectedVersion}>
                <SelectTrigger className="w-[260px] max-w-full self-center" aria-label="切换版本">
                  <SelectValue placeholder="选择版本" />
                </SelectTrigger>
                <SelectContent>
                  {versionOptions.map((version) => (
                    <SelectItem key={version.version} value={version.version}>
                      {version.version} · {EXTENSION_VERSION_STATUS[version.status].label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {activeVersion?.status === 'published' ? (
                <Button
                  size="sm"
                  variant="destructive-outline"
                  aria-label={`下架版本 ${versionKey}`}
                  title={`下架版本 ${versionKey}`}
                  onClick={() => onUnpublishVersion(shown, versionKey)}
                >
                  下架
                </Button>
              ) : null}
            </div>
          ) : null}
        </header>

        {shown ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {detail && activeVersion ? (
              <ExtensionSheetContextBar
                section={section}
                onSectionChange={handleSectionChange}
                extension={shown}
                detail={detail}
                version={activeVersion}
                reviewPending={reviewPending}
              />
            ) : (
              <Skeleton className="mx-4 my-3 h-32 shrink-0" />
            )}

            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
              {loadFailed ? (
                <LoadFailedPanel onRetry={() => remote.reload()} />
              ) : detail && activeVersion ? (
                <div className="mx-4 mb-3 flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border bg-card">
                  {section === 'capability' ? (
                    <div className="min-h-0 flex-1 overflow-y-auto p-4">
                      {reviewPending && shown.type === 'plugin' ? (
                        <ReviewAreaSkeleton />
                      ) : (
                        <ExtensionSheetCapability version={activeVersion} />
                      )}
                    </div>
                  ) : (
                    <div
                      className={cn(
                        'min-h-0 flex-1',
                        section === 'body'
                          ? 'flex flex-col overflow-hidden'
                          : 'overflow-y-auto p-4',
                      )}
                    >
                      {section === 'review' ? (
                        reviewPending && shown.type === 'plugin' ? (
                          <ReviewAreaSkeleton />
                        ) : (
                          <ExtensionSheetReview
                            version={activeVersion}
                            reviewPending={reviewPending}
                          />
                        )
                      ) : null}
                      {section === 'body' ? (
                        reviewPending && shown.type === 'skill' ? (
                          <div className="p-4">
                            <ReviewAreaSkeleton />
                          </div>
                        ) : (
                          <ExtensionSheetSkillBody skillDocument={activeVersion.skillDocument} />
                        )
                      ) : null}
                      {section === 'versions' ? (
                        <ExtensionSheetVersions
                          detail={detail}
                          version={activeVersion}
                          onSelectVersion={setSelectedVersion}
                        />
                      ) : null}
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function ReviewAreaSkeleton() {
  return (
    <div className="flex w-full flex-col gap-2">
      <Skeleton className="h-4 w-2/3" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-5/6" />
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
