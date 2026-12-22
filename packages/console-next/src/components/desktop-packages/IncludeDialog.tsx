/**
 * @file 纳入官方最新版
 * @desc 未纳入或纳入失败时确认后发起下载。已在下载、待发布或已发布时只说明状态，不重复请求。
 *   官方源不可达时不提供发起按钮
 * @author TraeCode
 */
import { useMemo } from 'react';

import { DangerConfirm, type DangerRequest } from '@/components/common/FormDialog';
import { Alert, AlertBody, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { includeOfficial, type DesktopPackage, type OfficialLatest } from '@/contracts/desktop';
import type { RemoteStatus } from '@/hooks/useRemoteData';
import { canStartInclude } from '@/lib/desktop-view';
import { officialInclusion } from '@/lib/governance';
import { TriangleAlertIcon } from 'lucide-react';

export function IncludeDialog({
  open,
  packages,
  official,
  officialStatus,
  onClose,
  onDone,
}: {
  open: boolean;
  packages: DesktopPackage[];
  official: OfficialLatest | undefined;
  officialStatus: RemoteStatus;
  onClose: () => void;
  onDone: () => void;
}) {
  const inclusion =
    official && packages
      ? officialInclusion(official, {
          packages,
          latestArtifactDesktopVersion: null,
          serverUrl: null,
        })
      : null;
  const start =
    open && officialStatus === 'ready' && inclusion !== null && canStartInclude(inclusion);

  const request = useMemo<DangerRequest | null>(() => {
    if (!start || !official || !inclusion) return null;
    const version = official.official.version;
    const failed = inclusion === 'failed';
    const impacts = [
      '从官方源下载该版本，校验通过后自动封装并进入待发布。',
      '不会自动切换当前下发版本。',
      '重复发起不会新建第二个下载。',
    ];
    if (official.comparison === 'behind' && official.current) {
      impacts.splice(
        1,
        0,
        `当前下发 ${official.current.version} 高于官方最新版，纳入不会把它换下来。`,
      );
    }
    return {
      title: failed ? `重新纳入 ${version}` : `纳入官方 ${version}`,
      confirmLabel: failed ? '重新下载' : '开始下载',
      successMessage: '官方版本已纳入',
      impacts,
      run: async () => {
        await includeOfficial(version);
      },
    };
  }, [start, official, inclusion]);

  const explain = open && !start;

  return (
    <>
      <DangerConfirm request={request} onClose={onClose} onDone={onDone} />
      <Dialog open={explain} onOpenChange={(next) => (next ? undefined : onClose())}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>纳入官方最新版</DialogTitle>
            <DialogDescription>已纳入的版本不会重复下载。</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <IncludeExplain
              official={official}
              officialStatus={officialStatus}
              inclusion={inclusion}
            />
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              关闭
            </Button>
            {officialStatus === 'ready' && inclusion && !canStartInclude(inclusion) ? (
              <Button
                onClick={() => {
                  onClose();
                  document.getElementById('official-task')?.scrollIntoView({ block: 'start' });
                }}
              >
                查看下载任务
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function IncludeExplain({
  official,
  officialStatus,
  inclusion,
}: {
  official: OfficialLatest | undefined;
  officialStatus: RemoteStatus;
  inclusion: ReturnType<typeof officialInclusion> | null;
}) {
  if (officialStatus === 'loading' || (officialStatus === 'ready' && !official)) {
    return <p className="text-sm text-muted-foreground">正在查询官方最新版。</p>;
  }
  if (officialStatus === 'forbidden') {
    return (
      <Alert>
        <TriangleAlertIcon />
        <AlertBody>
          <AlertTitle>无权查看官方源</AlertTitle>
          <AlertDescription>当前账号无权查询官方最新版，因此不能发起纳入。</AlertDescription>
        </AlertBody>
      </Alert>
    );
  }
  if (officialStatus === 'error' || !official || !inclusion) {
    return (
      <Alert variant="danger">
        <TriangleAlertIcon />
        <AlertBody>
          <AlertTitle>官方源不可达</AlertTitle>
          <AlertDescription>
            官方升级源拉取失败，暂时不能纳入。可以稍后刷新，或手动上传历史版本。
          </AlertDescription>
        </AlertBody>
      </Alert>
    );
  }
  const version = official.official.version;
  return (
    <Alert variant="warn">
      <TriangleAlertIcon />
      <AlertBody>
        <AlertTitle>{`${version} 已纳入，无需重复发起`}</AlertTitle>
        <AlertDescription>
          {inclusion === 'downloading'
            ? '下载还在进行，完成后自动封装并进入待发布。'
            : inclusion === 'current'
              ? '该版本就是当前下发。'
              : '重复点击不会新建第二个下载。'}
        </AlertDescription>
      </AlertBody>
    </Alert>
  );
}
