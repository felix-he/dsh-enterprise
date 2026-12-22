/**
 * @file 装配包独立详情页
 * @desc 组成与文件页签；校验事实在页头第二行。列表无单条接口，凭 listArtifacts 定位版本。
 *   选中文件走查询参数 file（replace 更新）；默认页签「组成」，非空 file 时初始为「文件」。
 * @author felix
 */
import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeftIcon } from 'lucide-react';

import { ArtifactDetailComposition } from '@/components/artifacts/ArtifactDetailComposition';
import { ArtifactDetailFilesWorkspace } from '@/components/artifacts/ArtifactDetailFilesWorkspace';
import { DeleteArtifactDialog } from '@/components/artifacts/DeleteArtifactDialog';
import { WithdrawDialog, type WithdrawRequest } from '@/components/artifacts/WithdrawDialog';
import { CopyableText } from '@/components/common/CopyableText';
import { PageForbiddenPanel, StatePanel } from '@/components/common/StatePanel';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { getArtifactComposition, listArtifacts, type Artifact } from '@/contracts/artifacts';
import { useRemoteData } from '@/hooks/useRemoteData';
import {
  formatAnchorVerification,
  manifestSha256Short,
  parseArtifactDetailRoute,
  totalCompositionBytes,
} from '@/lib/artifact-detail';
import { anchorAfterWithdraw } from '@/lib/governance';
import { formatBytes, formatCount, formatRecordTime } from '@/lib/format';
import { ARTIFACT_STATUS } from '@/lib/status';

const NO_ARTIFACTS: Artifact[] = [];

function useArtifactRecord(artifactId: string, version: string) {
  const remote = useRemoteData((signal) => listArtifacts(signal).then((res) => res.artifacts), []);
  const artifacts = remote.forcedEmpty ? NO_ARTIFACTS : (remote.data ?? NO_ARTIFACTS);
  const record = useMemo(
    () => artifacts.find((a) => a.artifactId === artifactId && a.version === version) ?? null,
    [artifacts, artifactId, version],
  );
  return { remote, artifacts, record };
}

export function ArtifactDetail() {
  const params = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const { artifactId, version } = parseArtifactDetailRoute(
    params.artifactId ?? '',
    params.version ?? '',
  );

  const fileParam = searchParams.get('file') ?? '';
  const initialTab = fileParam.trim() ? 'files' : 'composition';
  const [tab, setTab] = useState(initialTab);

  const { remote, artifacts, record } = useArtifactRecord(artifactId, version);

  const compositionProbe = useRemoteData(
    (signal) => getArtifactComposition(artifactId, version, signal),
    [artifactId, version],
  );

  const composition = compositionProbe.status === 'ready' ? compositionProbe.data : undefined;

  const [withdrawing, setWithdrawing] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const withdrawRequest = useMemo<WithdrawRequest | null>(
    () =>
      record && withdrawing
        ? { target: record, anchorShift: anchorAfterWithdraw(artifacts, record) }
        : null,
    [artifacts, record, withdrawing],
  );

  const setFileQuery = (path: string | null) => {
    const next = new URLSearchParams(searchParams);
    const trimmed = path?.trim();
    if (trimmed) next.set('file', trimmed);
    else next.delete('file');
    setSearchParams(next, { replace: true });
  };

  const compStatus = compositionProbe.status;
  const factsLoading = compStatus === 'loading';
  const pluginCount = factsLoading ? '—' : composition ? String(composition.plugins.length) : '—';
  const trimCount = factsLoading ? '—' : composition ? String(composition.trims.length) : '—';
  const fileCount = factsLoading ? '—' : composition ? formatCount(composition.files.length) : '—';
  const totalSize = factsLoading
    ? '—'
    : composition
      ? formatBytes(totalCompositionBytes(composition.files))
      : '—';

  const anchorText = useMemo(() => {
    if (!record) return '—';
    if (compStatus === 'loading') return '—';
    if (compStatus === 'forbidden') return '当前账号无权查看装配包组成';
    if (compStatus !== 'ready' || !composition) {
      return formatAnchorVerification(record.desktopVersion, null, 'composition-error');
    }
    return formatAnchorVerification(record.desktopVersion, composition.desktopVersion, 'ready');
  }, [record, compStatus, composition]);

  const manifestShort = record ? manifestSha256Short(record.manifestSha256) : '';

  const reloadList = () => {
    remote.reload();
    compositionProbe.reload();
  };

  if (remote.status === 'forbidden') {
    return (
      <Card>
        <PageForbiddenPanel />
      </Card>
    );
  }

  if (remote.status === 'error') {
    return (
      <Card>
        <StatePanel
          tone="danger"
          title="加载失败"
          desc="列表数据没有返回，请重试；持续出现请提供请求时间。"
          actions={
            <Button variant="outline" size="sm" onClick={remote.reload}>
              重试
            </Button>
          }
        />
      </Card>
    );
  }

  if (remote.status === 'ready' && !record) {
    return (
      <Card>
        <StatePanel
          tone="danger"
          title="该版本不在登记里"
          desc={`未找到装配包 ${artifactId} 的版本 ${version}。可能已删除或链接有误。`}
          actions={
            <Button variant="outline" size="sm" asChild>
              <Link to="/artifacts">返回列表</Link>
            </Button>
          }
        />
      </Card>
    );
  }

  if (remote.status === 'loading' || !record) {
    return (
      <div className="flex flex-col gap-3">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-20 w-full" />
      </div>
    );
  }

  const statusWord = ARTIFACT_STATUS[record.status];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="mb-2 flex shrink-0 flex-col gap-2">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h1 className="text-page font-semibold tracking-[-0.01em]">
              <span className="font-mono">{record.artifactId}</span>
              <span className="text-muted-foreground"> · </span>
              <span className="font-mono">{record.version}</span>
            </h1>
            {record.desktopVersion ? <Badge>{record.desktopVersion}</Badge> : null}
            <Badge variant={statusWord.tone}>{statusWord.label}</Badge>
            <span className="font-mono text-xs text-muted-foreground">
              {formatRecordTime(record.createdAt)}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button variant="outline" size="sm" asChild>
              <Link to="/artifacts">
                <ArrowLeftIcon className="size-4" />
                返回列表
              </Link>
            </Button>
            {record.status === 'registered' ? (
              <Button variant="destructive-outline" size="sm" onClick={() => setWithdrawing(true)}>
                撤回
              </Button>
            ) : (
              <Button variant="destructive-outline" size="sm" onClick={() => setDeleting(true)}>
                删除
              </Button>
            )}
          </div>
        </div>
        <p className="text-sm text-muted-foreground">
          {`${pluginCount} 个插件 · ${trimCount} 条裁剪 · ${fileCount} 个文件 · ${totalSize} · 清单摘要 `}
          <CopyableText value={record.manifestSha256} display={manifestShort} mono />
          {` · ${anchorText}`}
        </p>
      </header>

      <Tabs className="min-h-0 flex-1" value={tab} onValueChange={setTab}>
        <TabsList className="shrink-0" variant="line">
          <TabsTrigger value="composition">组成</TabsTrigger>
          <TabsTrigger value="files">文件</TabsTrigger>
        </TabsList>
        {compositionProbe.status === 'loading' ? (
          <div className="flex flex-col gap-3 pt-2">
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
          </div>
        ) : compositionProbe.status !== 'ready' || !composition ? (
          <StatePanel
            tone={compositionProbe.status === 'forbidden' ? 'neutral' : 'danger'}
            title={compositionProbe.status === 'forbidden' ? '无权查看组成' : '加载失败'}
            desc={
              compositionProbe.status === 'forbidden'
                ? '当前账号无权查看装配包组成。如需权限，请联系管理员。'
                : '组成清单没有返回，请重试；持续出现请提供请求时间。'
            }
            actions={
              compositionProbe.status === 'forbidden' ? undefined : (
                <Button variant="outline" size="sm" onClick={compositionProbe.reload}>
                  重试
                </Button>
              )
            }
          />
        ) : (
          <>
            <TabsContent value="composition" className="min-h-0 flex-1 overflow-auto pt-2">
              <ArtifactDetailComposition composition={composition} />
            </TabsContent>
            <TabsContent value="files" className="min-h-0 flex-1 overflow-auto pt-2">
              <ArtifactDetailFilesWorkspace
                artifactId={record.artifactId}
                version={record.version}
                files={composition.files}
                selectedPath={fileParam || null}
                onSelectPath={setFileQuery}
              />
            </TabsContent>
          </>
        )}
      </Tabs>

      <WithdrawDialog
        request={withdrawRequest}
        onClose={() => setWithdrawing(false)}
        onDone={reloadList}
      />
      <DeleteArtifactDialog
        target={deleting ? record : null}
        onClose={() => setDeleting(false)}
        onDone={() => navigate('/artifacts')}
      />
    </div>
  );
}
