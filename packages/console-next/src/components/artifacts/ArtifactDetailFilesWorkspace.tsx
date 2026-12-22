/**
 * @file 装配包详情文件工作区
 * @desc 占满父级 TabsContent 余高（h-full）；左树约 320px + 右预览，各自内部滚动。
 *   窄屏树限高约 240px；路径过滤为组件 state，选中文件同步 URL 查询参数 file。
 * @author felix
 */
import { useMemo, useState } from 'react';

import { ArtifactCodeViewer } from '@/components/artifacts/ArtifactCodeViewer';
import { CopyableText } from '@/components/common/CopyableText';
import { FileTree, fileTreeHasFilteredMatch } from '@/components/common/FileTree';
import { StatePanel } from '@/components/common/StatePanel';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { previewArtifactFile, type ArtifactComposition } from '@/contracts/artifacts';
import { useRemoteData } from '@/hooks/useRemoteData';
import { compositionHasFile } from '@/lib/artifact-detail';
import { formatBytes, formatCount } from '@/lib/format';

function FilePreviewPanel({
  artifactId,
  version,
  path,
}: {
  artifactId: string;
  version: string;
  path: string;
}) {
  const preview = useRemoteData(
    (signal) => previewArtifactFile(artifactId, version, path, signal),
    [artifactId, version, path],
  );

  if (preview.status === 'loading') {
    return (
      <div className="flex flex-1 flex-col gap-2 p-3">
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }
  if (preview.status !== 'ready' || !preview.data) {
    return (
      <div className="flex flex-1 items-start p-3">
        <StatePanel
          tone={preview.status === 'forbidden' ? 'neutral' : 'danger'}
          title={preview.status === 'forbidden' ? '无权查看该文件' : '加载失败'}
          desc={
            preview.status === 'forbidden'
              ? undefined
              : '文件预览没有返回，请重试；持续出现请提供请求时间。'
          }
          actions={
            preview.status === 'forbidden' ? undefined : (
              <Button variant="outline" size="sm" onClick={preview.reload}>
                重试
              </Button>
            )
          }
        />
      </div>
    );
  }

  const file = preview.data;
  const shaShort =
    file.sha256.length > 24 ? `${file.sha256.slice(0, 12)}…${file.sha256.slice(-8)}` : file.sha256;

  return (
    <div className="flex min-h-0 flex-1 flex-col" aria-busy={preview.refreshing || undefined}>
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-2 text-xs">
        <span className="min-w-0 max-w-full truncate font-mono" title={file.path}>
          {file.path}
        </span>
        <span className="font-mono text-muted-foreground tabular-nums">
          {formatBytes(file.size)}
        </span>
        <span className="ml-auto flex min-w-0 max-w-[min(100%,280px)] items-center gap-1">
          <CopyableText value={file.sha256} display={shaShort} mono />
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">
        {file.content !== undefined ? (
          <ArtifactCodeViewer filePath={file.path} value={file.content} />
        ) : (
          <p className="p-3 text-xs text-muted-foreground">
            该文件不是文本或超过 256 KiB，不提供内容预览。
          </p>
        )}
      </div>
    </div>
  );
}

export interface ArtifactDetailFilesWorkspaceProps {
  artifactId: string;
  version: string;
  files: ArtifactComposition['files'];
  selectedPath: string | null;
  onSelectPath: (path: string | null) => void;
}

export function ArtifactDetailFilesWorkspace({
  artifactId,
  version,
  files,
  selectedPath,
  onSelectPath,
}: ArtifactDetailFilesWorkspaceProps) {
  const [pathFilter, setPathFilter] = useState('');
  const hasMatch = useMemo(() => fileTreeHasFilteredMatch(files, pathFilter), [files, pathFilter]);

  const selectedValid = useMemo(() => {
    if (!selectedPath?.trim()) return null;
    if (!compositionHasFile(files, selectedPath)) return null;
    return selectedPath;
  }, [files, selectedPath]);

  if (files.length === 0) {
    return <p className="text-xs text-muted-foreground">组成清单没有记录文件。</p>;
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <p className="shrink-0 text-xs text-muted-foreground">
        {`共 ${formatCount(files.length)} 个文件；点选文件查看大小、摘要与文本内容。`}
      </p>
      <div className="flex min-h-0 flex-1 flex-col gap-3 max-[900px]:min-h-0 min-[901px]:flex-row">
        <div className="flex w-full min-[901px]:w-[320px] shrink-0 flex-col gap-2 min-[901px]:min-h-0">
          <Input
            value={pathFilter}
            onChange={(e) => setPathFilter(e.target.value)}
            placeholder="按完整路径过滤"
            aria-label="按完整路径过滤"
          />
          {!hasMatch ? (
            <p className="text-xs text-muted-foreground">没有匹配的路径</p>
          ) : (
            <div className="min-h-0 max-h-60 overflow-y-auto min-[901px]:max-h-none min-[901px]:flex-1">
              <FileTree
                label="装配包文件"
                files={files}
                selected={selectedValid}
                pathFilter={pathFilter}
                onSelect={(path) => onSelectPath(path)}
              />
            </div>
          )}
        </div>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-md border min-[901px]:min-h-0 max-[900px]:min-h-[200px]">
          {!selectedPath?.trim() ? (
            <p className="p-3 text-xs text-muted-foreground">点选左侧文件查看预览。</p>
          ) : !selectedValid ? (
            <p className="p-3 text-xs text-muted-foreground">组成清单没有这个文件</p>
          ) : (
            <FilePreviewPanel
              key={selectedValid}
              artifactId={artifactId}
              version={version}
              path={selectedValid}
            />
          )}
        </div>
      </div>
    </div>
  );
}
