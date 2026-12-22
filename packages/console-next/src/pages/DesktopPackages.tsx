/**
 * @file 桌面安装包页
 * @desc 原型 v3/desktop.html：当前下发、版本列表、官方纳入、发布前置、漂移四态、操作记录空态。
 *   页头只放纳入与手动上传两个动作（§5.2）；刷新在版本列表工具栏。
 *   存在下载中或封装进行中时每 3 秒重拉列表，连续 3 次失败停止并在列表卡标「刷新失败」。
 *   版本列表行内提供重新封装；当前下发卡与已发布行可复制分发链接
 * @author TraeCode
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { DownloadIcon, TriangleAlertIcon, UploadIcon } from 'lucide-react';
import { cmpSemver } from '@dsh-enterprise/shared/semver';

import { PageForbiddenPanel, StatePanel } from '@/components/common/StatePanel';
import {
  GenerateArtifactConfirm,
  PublishDialog,
  RegisterConfirm,
  RepackageConfirm,
  RollbackDialog,
} from '@/components/desktop-packages/DesktopActions';
import { CurrentReleaseCard } from '@/components/desktop-packages/CurrentReleaseCard';
import { DesktopListCard } from '@/components/desktop-packages/DesktopListCard';
import { DesktopSheet } from '@/components/desktop-packages/DesktopSheet';
import { AuditCard, DriftCard, PrecheckCard } from '@/components/desktop-packages/DesktopSideCards';
import { IncludeDialog } from '@/components/desktop-packages/IncludeDialog';
import { OfficialTaskCard } from '@/components/desktop-packages/OfficialTaskCard';
import { UploadDialog } from '@/components/desktop-packages/UploadDialog';
import { PageHeader } from '@/components/layout/PageHeader';
import { Alert, AlertAction, AlertBody, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { getOfficialLatest, listDesktopPackages, type DesktopPackage } from '@/contracts/desktop';
import { refreshGovernanceSnapshot } from '@/hooks/useGovernanceSnapshot';
import { useRemoteData } from '@/hooks/useRemoteData';
import {
  activeTask,
  needsDesktopPoll,
  officialActivityHint,
  pendingCandidate,
  rollbackCandidates,
  sortByUpdatedDesc,
} from '@/lib/desktop-view';
import { deriveReleaseBlockers, currentPackage } from '@/lib/governance';

const POLL_MS = 3000;
const POLL_FAILS = 3;

type Action =
  | { type: 'upload' }
  | { type: 'include' }
  | { type: 'publish'; pkg: DesktopPackage }
  | { type: 'rollback'; version: string }
  | { type: 'register'; version: string }
  | { type: 'generate-current'; version: string }
  | { type: 'repackage'; pkg: DesktopPackage };

export function DesktopPackages() {
  const listRemote = useRemoteData(listDesktopPackages, [], { retainOnRefreshError: true });
  const officialRemote = useRemoteData(getOfficialLatest, []);
  const [viewingId, setViewingId] = useState<string | null>(null);
  const [action, setAction] = useState<Action | null>(null);

  const packages = listRemote.forcedEmpty ? [] : (listRemote.data?.packages ?? []);
  const sorted = useMemo(() => sortByUpdatedDesc(packages), [packages]);
  const anchor = listRemote.data?.latestArtifactDesktopVersion ?? null;
  const serverUrl = listRemote.data?.serverUrl ?? null;
  const current = listRemote.data ? currentPackage(listRemote.data) : null;
  const candidates = useMemo(() => rollbackCandidates(sorted), [sorted]);
  const rollbackTarget = current
    ? candidates.find((item) => cmpSemver(item.version, current.version) < 0)
    : undefined;
  const task = useMemo(() => activeTask(sorted), [sorted]);
  const pending = useMemo(() => pendingCandidate(sorted), [sorted]);
  const viewing = sorted.find((pkg) => pkg.id === viewingId) ?? null;
  const officialVersion =
    officialRemote.status === 'ready' ? (officialRemote.data?.official.version ?? null) : null;
  const officialUnreachable = officialRemote.status === 'error';

  const polling =
    listRemote.status === 'ready' &&
    listRemote.refreshFailures < POLL_FAILS &&
    needsDesktopPoll(sorted);

  useEffect(() => {
    if (!polling) return;
    const id = window.setInterval(() => listRemote.reload(), POLL_MS);
    return () => window.clearInterval(id);
  }, [polling, listRemote.reload]);

  const signature = useMemo(
    () =>
      sorted
        .map(
          (pkg) =>
            `${pkg.id}:${pkg.status}:${pkg.isCurrent}:${pkg.enterprisePath ?? ''}:${pkg.packaging?.inFlight ?? false}`,
        )
        .join('|'),
    [sorted],
  );
  const seen = useRef<string | null>(null);
  useEffect(() => {
    if (listRemote.status !== 'ready') return;
    if (seen.current === null) {
      seen.current = signature;
      return;
    }
    if (seen.current === signature) return;
    seen.current = signature;
    void refreshGovernanceSnapshot();
  }, [signature, listRemote.status]);

  const reloadAll = () => {
    listRemote.reload();
    officialRemote.reload();
    void refreshGovernanceSnapshot();
  };

  const behind = useMemo(() => {
    if (!listRemote.data) return [];
    return deriveReleaseBlockers(listRemote.data)
      .filter((item) => item.reason === 'behind')
      .map((item) => item.version)
      .sort((a, b) => cmpSemver(b, a));
  }, [listRemote.data]);
  const unpackaged = useMemo(() => {
    if (!listRemote.data) return [];
    return deriveReleaseBlockers(listRemote.data).filter((item) => item.reason === 'unpackaged');
  }, [listRemote.data]);

  const blockedVersion = behind[0];
  const unpackagedBlock = unpackaged[0];
  const activityHint = officialActivityHint(
    officialRemote.status === 'ready' ? (officialRemote.data ?? null) : null,
    officialUnreachable,
    listRemote.data ?? { packages: sorted, latestArtifactDesktopVersion: anchor, serverUrl: null },
  );

  const header = (
    <PageHeader
      title="桌面安装包"
      badge={<Badge>生产环境</Badge>}
      desc="决定终端下发哪个桌面版本。官方源自动下载并封装；企业侧只有当装配包已锚定该版本时才能发布，否则服务端会以「适配锚落后」拒绝。"
      actions={
        <>
          <Button
            variant="outline"
            disabled={officialRemote.status === 'loading'}
            onClick={() => setAction({ type: 'include' })}
          >
            <DownloadIcon />
            纳入官方最新版
          </Button>
          <Button onClick={() => setAction({ type: 'upload' })}>
            <UploadIcon />
            手动上传
          </Button>
        </>
      }
    />
  );

  if (listRemote.status === 'forbidden') {
    return (
      <>
        {header}
        <Card>
          <PageForbiddenPanel />
        </Card>
      </>
    );
  }

  if (listRemote.status === 'error') {
    return (
      <>
        {header}
        <Card>
          <StatePanel
            tone="danger"
            title="加载失败"
            desc="版本列表没有返回，请重试；持续出现请提供请求时间。"
            actions={
              <Button variant="outline" size="sm" onClick={reloadAll}>
                重试
              </Button>
            }
          />
        </Card>
      </>
    );
  }

  return (
    <>
      {header}
      {blockedVersion ? (
        <Alert variant="danger">
          <TriangleAlertIcon />
          <AlertBody>
            <AlertTitle>{`${blockedVersion} 待发布被版本适配拦截`}</AlertTitle>
            <AlertDescription>
              {`最新装配包只锚定到 ${anchor ?? '—'}，低于待发布版本 ${behind.join(' / ')}。发布会被拒绝（适配锚落后），终端不会收到该版本。`}
            </AlertDescription>
          </AlertBody>
          <AlertAction>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setAction({ type: 'register', version: blockedVersion })}
            >
              去登记适配装配包
            </Button>
          </AlertAction>
        </Alert>
      ) : null}
      {unpackagedBlock ? (
        <Alert variant="danger">
          <TriangleAlertIcon />
          <AlertBody>
            <AlertTitle>{`${unpackagedBlock.version} 尚未封装`}</AlertTitle>
            <AlertDescription>
              {unpackagedBlock.lastError
                ? `最近一次封装失败：${unpackagedBlock.lastError}`
                : '企业包产物不在位，发布会被拒绝。'}
            </AlertDescription>
          </AlertBody>
        </Alert>
      ) : null}
      <div className="grid grid-cols-[minmax(0,1fr)_344px] items-start gap-4 max-[1360px]:grid-cols-1">
        <div className="flex min-w-0 flex-col gap-4">
          <CurrentReleaseCard
            current={current}
            loading={listRemote.status === 'loading'}
            activityHint={activityHint}
            canRollback={rollbackTarget !== undefined}
            serverUrl={serverUrl}
            onView={(pkg) => setViewingId(pkg.id)}
            onRollback={() => {
              if (rollbackTarget) setAction({ type: 'rollback', version: rollbackTarget.version });
            }}
            onGenerate={
              current
                ? () => setAction({ type: 'generate-current', version: current.version })
                : undefined
            }
          />
          <DesktopListCard
            packages={sorted}
            anchor={anchor}
            officialVersion={officialVersion}
            serverUrl={serverUrl}
            status={listRemote.status}
            refreshing={listRemote.refreshing}
            refreshFailed={listRemote.refreshFailures >= POLL_FAILS}
            onRefresh={reloadAll}
            onPublish={(pkg) => setAction({ type: 'publish', pkg })}
            onRollback={(pkg) => setAction({ type: 'rollback', version: pkg.version })}
            onRetry={() => setAction({ type: 'include' })}
            onRepackage={(pkg) => setAction({ type: 'repackage', pkg })}
            onView={(pkg) => setViewingId(pkg.id)}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <OfficialTaskCard
            task={task}
            official={officialRemote.data}
            officialStatus={officialRemote.status}
            listVersions={sorted}
          />
          <PrecheckCard candidate={pending} anchor={anchor} />
          <DriftCard
            currentVersion={current?.version ?? null}
            anchor={anchor}
            packages={sorted}
            official={officialRemote.data}
            officialUnreachable={officialUnreachable}
          />
          <AuditCard />
        </div>
      </div>
      <DesktopSheet pkg={viewing} anchor={anchor} onClose={() => setViewingId(null)} />
      <UploadDialog
        open={action?.type === 'upload'}
        onClose={() => setAction(null)}
        onDone={reloadAll}
      />
      <IncludeDialog
        open={action?.type === 'include'}
        packages={sorted}
        official={officialRemote.data}
        officialStatus={officialRemote.status}
        onClose={() => setAction(null)}
        onDone={reloadAll}
      />
      <PublishDialog
        pkg={action?.type === 'publish' ? action.pkg : null}
        anchor={anchor}
        onClose={() => setAction(null)}
        onDone={reloadAll}
        onRegister={(version) => setAction({ type: 'register', version })}
      />
      <RollbackDialog
        version={action?.type === 'rollback' ? action.version : null}
        currentVersion={current?.version ?? null}
        onClose={() => setAction(null)}
        onDone={reloadAll}
      />
      <RegisterConfirm
        version={action?.type === 'register' ? action.version : null}
        onClose={() => setAction(null)}
        onDone={reloadAll}
      />
      <GenerateArtifactConfirm
        version={action?.type === 'generate-current' ? action.version : null}
        onClose={() => setAction(null)}
        onDone={reloadAll}
      />
      <RepackageConfirm
        pkg={action?.type === 'repackage' ? action.pkg : null}
        onClose={() => setAction(null)}
        onDone={reloadAll}
        onAttemptFailed={reloadAll}
      />
    </>
  );
}
