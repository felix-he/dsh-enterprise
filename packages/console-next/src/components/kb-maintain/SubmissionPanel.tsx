/**
 * @file 待审投稿合入
 * @desc 默认预览投稿；源码可改后合入；对照仅在正式稿存在时分栏。路径与通过/驳回分开放。
 * @author felix-he
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ApiError } from '@/api';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import {
  approveAdminSubmission,
  getAdminSubmission,
  getAdminTree,
  listAdminSubmissions,
  rejectAdminSubmission,
  type KbAdminSubmissionRow,
  type KbFormalPreview,
  type KbTreeNode,
} from '@/contracts/kb-maintain';
import { formatActivityTime, formatBytes } from '@/lib/format';
import { MarkdownEditor } from './MarkdownEditor';
import { MarkdownPreview } from './MarkdownPreview';
import { SubmissionQueue } from './SubmissionQueue';
import {
  compareAbsenceNote,
  mergeDisposition,
  mergeDispositionLabel,
  type MergeDisposition,
} from './submission-disposition';
import { KB_MAINTAIN_WORKSPACE_SHELL } from './workspace-frame';

type ReviewView = 'preview' | 'source' | 'compare';

const DISPOSITION_BADGE: Record<
  Exclude<MergeDisposition, 'empty' | 'pending'>,
  'neutral' | 'warn' | 'danger'
> = {
  create: 'neutral',
  overwrite: 'warn',
  invalid: 'danger',
};

export interface SubmissionPanelProps {
  vaultId: string;
  onPendingCount?: (count: number) => void;
}

function submissionTitle(row: KbAdminSubmissionRow | undefined): string {
  if (!row) return '未选择投稿';
  return row.suggestedTitle?.trim() || row.suggestedPath?.trim() || row.id;
}

/**
 * 待审工作区
 * @param props 当前库与待审条数回调
 * @returns 队列与审阅区
 */
export function SubmissionPanel({ vaultId, onPendingCount }: SubmissionPanelProps) {
  const [rows, setRows] = useState<KbAdminSubmissionRow[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [targetPath, setTargetPath] = useState('');
  const [draft, setDraft] = useState('');
  const [formal, setFormal] = useState<KbFormalPreview | null>(null);
  /** 当前合入路径的对照是否已返回；未返回前不展示新建/覆盖/无效 */
  const [formalSettled, setFormalSettled] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [view, setView] = useState<ReviewView>('preview');
  const [tree, setTree] = useState<KbTreeNode[]>([]);
  const [linkTarget, setLinkTarget] = useState<string | null>(null);
  const detailSeq = useRef(0);
  const skipPathDebounce = useRef(true);

  const reload = useCallback(async () => {
    const { submissions } = await listAdminSubmissions(vaultId, 'pending');
    setRows(submissions);
  }, [vaultId]);

  useEffect(() => {
    void reload().catch(() => setRows([]));
  }, [reload]);

  useEffect(() => {
    onPendingCount?.(rows.length);
  }, [rows.length, onPendingCount]);

  useEffect(() => {
    void getAdminTree(vaultId)
      .then(({ tree: next }) => setTree(next))
      .catch(() => setTree([]));
  }, [vaultId]);

  useEffect(() => {
    if (selectedId && rows.some((r) => r.id === selectedId)) return;
    setSelectedId(rows[0]?.id ?? null);
  }, [rows, selectedId]);

  const applyReviewContext = useCallback(
    (ctx: Awaited<ReturnType<typeof getAdminSubmission>>, pinPath: boolean) => {
      if (!pinPath) {
        setDraft(ctx.content);
        setTargetPath(ctx.formal?.targetPath ?? ctx.submission.suggestedPath ?? '');
      }
      setFormal(ctx.formal);
      setFormalSettled(true);
    },
    [],
  );

  const loadDetail = useCallback(
    async (id: string, tp: string | undefined, pinPath: boolean) => {
      const seq = ++detailSeq.current;
      setDetailLoading(true);
      setFormal(null);
      setFormalSettled(false);
      try {
        const ctx = await getAdminSubmission(vaultId, id, tp);
        if (seq !== detailSeq.current) return;
        applyReviewContext(ctx, pinPath);
      } finally {
        if (seq === detailSeq.current) setDetailLoading(false);
      }
    },
    [vaultId, applyReviewContext],
  );

  useEffect(() => {
    if (!selectedId) return;
    skipPathDebounce.current = true;
    setDraft('');
    setFormal(null);
    setFormalSettled(false);
    setLinkTarget(null);
    const row = rows.find((r) => r.id === selectedId);
    const pathHint = row?.suggestedPath ?? '';
    setTargetPath(pathHint);
    void loadDetail(selectedId, pathHint || undefined, false).catch((err) =>
      toast.error(err instanceof ApiError ? err.message : '加载失败'),
    );
  }, [selectedId, rows, loadDetail]);

  useEffect(() => {
    if (!selectedId || skipPathDebounce.current) {
      skipPathDebounce.current = false;
      return;
    }
    const trimmed = targetPath.trim();
    detailSeq.current += 1;
    setFormal(null);
    setFormalSettled(false);
    if (!trimmed) {
      setDetailLoading(false);
      return;
    }
    const timer = window.setTimeout(() => {
      void loadDetail(selectedId, trimmed, true).catch((err) =>
        toast.error(err instanceof ApiError ? err.message : '加载失败'),
      );
    }, 320);
    return () => clearTimeout(timer);
  }, [targetPath, selectedId, loadDetail]);

  const selected = rows.find((r) => r.id === selectedId);
  const disposition = mergeDisposition(targetPath, formal, formalSettled);
  const dispositionLabel = mergeDispositionLabel(disposition);
  const absenceNote = compareAbsenceNote(disposition);
  const actionsEnabled = Boolean(selectedId) && !detailLoading;
  const showFormalColumn = view === 'compare' && disposition === 'overwrite';

  const reread = useCallback(() => {
    if (!selectedId) return;
    const trimmed = targetPath.trim();
    if (!trimmed) {
      detailSeq.current += 1;
      setFormal(null);
      setFormalSettled(false);
      setDetailLoading(false);
      return;
    }
    void loadDetail(selectedId, trimmed, true).catch((err) =>
      toast.error(err instanceof ApiError ? err.message : '加载失败'),
    );
  }, [selectedId, targetPath, loadDetail]);

  async function approve() {
    if (!selectedId || !targetPath.trim() || detailLoading) return;
    const tp = targetPath.trim();
    try {
      const ctx = await getAdminSubmission(vaultId, selectedId, tp);
      const nextFormal = ctx.formal;
      if (!nextFormal) {
        setFormal(null);
        setFormalSettled(true);
        toast.error('合入路径无效');
        return;
      }
      await approveAdminSubmission(vaultId, selectedId, {
        targetPath: tp,
        content: draft,
        formalSha256: nextFormal?.exists ? nextFormal.sha256 : null,
      });
      toast.success('已通过并合入正式库');
      await reload();
      setSelectedId(null);
      setTargetPath('');
      setDraft('');
      setFormal(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        toast.error('正式正文已变化，请重新读取后再合入');
      } else {
        toast.error(err instanceof ApiError ? err.message : '合入失败');
      }
    }
  }

  async function reject() {
    if (!selectedId || detailLoading) return;
    try {
      await rejectAdminSubmission(vaultId, selectedId);
      toast.success('已驳回');
      await reload();
      setSelectedId(null);
      setTargetPath('');
      setDraft('');
      setFormal(null);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : '驳回失败');
    }
  }

  const preview = useMemo(
    () => (
      <MarkdownPreview markdown={draft} tree={tree} onOpenDoc={(path) => setLinkTarget(path)} />
    ),
    [draft, tree],
  );

  return (
    <div className={KB_MAINTAIN_WORKSPACE_SHELL}>
      <aside className="flex w-[260px] shrink-0 flex-col border-r bg-muted/30">
        <div className="min-h-0 flex-1 overflow-auto">
          <SubmissionQueue rows={rows} selectedId={selectedId} onSelect={setSelectedId} />
        </div>
      </aside>
      {selectedId ? (
        <section className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex items-start justify-between gap-3 border-b px-3 py-2">
            <div className="min-w-0">
              <div className="truncate text-sm font-medium">{submissionTitle(selected)}</div>
              <div className="truncate text-xs text-muted-foreground">
                {selected?.submitterUsername ?? '—'} · {formatActivityTime(selected?.createdAt)} ·{' '}
                {formatBytes(selected?.bytes)}
                {detailLoading ? ' · 加载投稿…' : ''}
              </div>
              {linkTarget ? (
                <div className="truncate font-mono text-xs text-muted-foreground">
                  链接指向 {linkTarget}
                </div>
              ) : null}
            </div>
            <ToggleGroup
              type="single"
              size="sm"
              variant="outline"
              value={view}
              onValueChange={(next) => {
                if (next === 'preview' || next === 'source' || next === 'compare') setView(next);
              }}
              aria-label="审阅视图"
            >
              <ToggleGroupItem value="preview">预览</ToggleGroupItem>
              <ToggleGroupItem value="source">源码</ToggleGroupItem>
              <ToggleGroupItem value="compare">对照</ToggleGroupItem>
            </ToggleGroup>
          </div>
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {detailLoading && draft === '' ? (
              <p className="px-6 py-5 text-sm text-muted-foreground">加载投稿…</p>
            ) : view === 'source' ? (
              <MarkdownEditor className="min-h-0 flex-1" value={draft} onChange={setDraft} />
            ) : showFormalColumn ? (
              <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden md:grid-cols-2">
                <div className="flex min-h-0 flex-col overflow-hidden border-r">
                  <p className="shrink-0 border-b px-3 py-1.5 text-xs text-muted-foreground">
                    投稿
                  </p>
                  <div className="min-h-0 flex-1 overflow-hidden">{preview}</div>
                </div>
                <div className="flex min-h-0 flex-col overflow-hidden">
                  <p className="shrink-0 truncate border-b px-3 py-1.5 text-xs text-muted-foreground">
                    正式库
                    {formal?.sha256 ? ` · ${formal.sha256.slice(0, 12)}` : ''}
                  </p>
                  <div className="min-h-0 flex-1 overflow-hidden">
                    <MarkdownPreview
                      markdown={formal?.content ?? ''}
                      tree={tree}
                      onOpenDoc={(path) => setLinkTarget(path)}
                    />
                  </div>
                </div>
              </div>
            ) : (
              <>
                {view === 'compare' && absenceNote ? (
                  <p className="shrink-0 border-b px-3 py-1.5 text-xs text-muted-foreground">
                    {absenceNote}
                  </p>
                ) : null}
                <div className="min-h-0 flex-1 overflow-hidden">{preview}</div>
              </>
            )}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-t px-3 py-2">
            <Input
              className="h-8 min-w-[220px] flex-1 font-mono text-sm"
              value={targetPath}
              onChange={(e) => setTargetPath(e.target.value)}
              disabled={detailLoading}
              aria-label="合入路径"
              placeholder="合入路径"
            />
            {dispositionLabel ? (
              <Badge
                variant={
                  DISPOSITION_BADGE[disposition as Exclude<MergeDisposition, 'empty' | 'pending'>]
                }
              >
                {dispositionLabel}
              </Badge>
            ) : null}
            <Button
              size="sm"
              variant="outline"
              disabled={!selectedId || detailLoading}
              onClick={reread}
            >
              重新读取
            </Button>
            <span className="mx-1 hidden h-4 w-px bg-border sm:block" />
            <Button
              size="sm"
              variant="outline"
              onClick={() => void reject()}
              disabled={!actionsEnabled}
            >
              驳回
            </Button>
            <Button
              size="sm"
              onClick={() => void approve()}
              disabled={
                !actionsEnabled ||
                disposition === 'empty' ||
                disposition === 'pending' ||
                disposition === 'invalid'
              }
            >
              通过
            </Button>
          </div>
        </section>
      ) : (
        <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
          {rows.length === 0 ? '暂无待审' : '选择一条待审记录'}
        </div>
      )}
    </div>
  );
}
