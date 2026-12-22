/**
 * @file 装配包页
 * @desc 原型 v3/artifacts.html：页头（刷新 + 登记装配包）→ 适配锚落后告警 → 三指标 → 列表卡；
 *   查看进入独立详情页，撤回走确认对话框。列表经 useRemoteData 加载（承载四态）；阻断来自治理快照，
 *   与外壳顶栏、桌面发布同源。撤回成功后列表与快照一起重拉。
 *   页头「生成装配包」按镜像内代码编译登记；「登记装配包」上传开发机 tar（artifactRegister）。
 *   告警动作指向桌面安装包页的一键登记适配装配包
 * @author TraeCode
 */
import { useMemo, useState } from 'react';
import { PlusIcon, RefreshCwIcon, TriangleAlertIcon } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';

import { ArtifactListCard } from '@/components/artifacts/ArtifactListCard';
import { GenerateArtifactButton } from '@/components/artifacts/GenerateArtifactButton';
import {
  NO_CURRENT_DESKTOP,
  RegisterArtifactButton,
} from '@/components/artifacts/RegisterArtifactButton';
import { DeleteArtifactDialog } from '@/components/artifacts/DeleteArtifactDialog';
import { WithdrawDialog, type WithdrawRequest } from '@/components/artifacts/WithdrawDialog';
import { CapabilityGap } from '@/components/common/CapabilityGap';
import { MetricCard } from '@/components/common/MetricCard';
import { PageForbiddenPanel } from '@/components/common/StatePanel';
import { PageHeader } from '@/components/layout/PageHeader';
import { Alert, AlertAction, AlertBody, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { CAPABILITIES } from '@/config/capabilities';
import { listArtifacts, type Artifact } from '@/contracts/artifacts';
import { refreshGovernanceSnapshot, useGovernanceSnapshot } from '@/hooks/useGovernanceSnapshot';
import { useRemoteData } from '@/hooks/useRemoteData';
import {
  anchorAfterWithdraw,
  currentPackage,
  deriveReleaseBlockers,
  latestRegistered,
} from '@/lib/governance';
import { artifactDetailPath } from '@/lib/artifact-detail';
import { cmpSemver } from '@dsh-enterprise/shared/semver';

const NO_ARTIFACTS: Artifact[] = [];

function useBehindVersions(): string[] {
  const { snapshot } = useGovernanceSnapshot();
  return useMemo(() => {
    if (!snapshot?.desktop.ok) return [];
    return deriveReleaseBlockers(snapshot.desktop.data)
      .filter((blocker) => blocker.reason === 'behind')
      .map((blocker) => blocker.version)
      .sort((a, b) => cmpSemver(b, a));
  }, [snapshot]);
}

export function Artifacts() {
  const navigate = useNavigate();
  const remote = useRemoteData((signal) => listArtifacts(signal).then((res) => res.artifacts), []);
  const { snapshot } = useGovernanceSnapshot();
  const artifacts = remote.forcedEmpty ? NO_ARTIFACTS : (remote.data ?? NO_ARTIFACTS);
  const behind = useBehindVersions();
  const [withdrawing, setWithdrawing] = useState<Artifact | null>(null);
  const [deleting, setDeleting] = useState<Artifact | null>(null);

  const stats = useMemo(() => {
    const registered = artifacts.filter((item) => item.status === 'registered');
    const desktops = [
      ...new Set(
        registered.map((item) => item.desktopVersion).filter((v): v is string => v !== null),
      ),
    ].sort(cmpSemver);
    return {
      registered: registered.length,
      withdrawn: artifacts.length - registered.length,
      desktops,
      anchorSource: latestRegistered(artifacts),
    };
  }, [artifacts]);

  const withdrawRequest = useMemo<WithdrawRequest | null>(
    () =>
      withdrawing
        ? { target: withdrawing, anchorShift: anchorAfterWithdraw(artifacts, withdrawing) }
        : null,
    [artifacts, withdrawing],
  );

  const ready = remote.status === 'ready';
  const loading = remote.status === 'loading';
  const anchor = stats.anchorSource?.desktopVersion ?? null;
  const highestBehind = ready ? behind[0] : undefined;
  const count = (n: number) => (ready ? String(n) : '—');

  const reloadAll = () => {
    remote.reload();
    void refreshGovernanceSnapshot();
  };

  const header = (
    <PageHeader
      title="装配包"
      badge={<Badge>企业封装</Badge>}
      desc="装配包把桌面版本、插件集合与裁剪规则固定成可下发的一层。它的适配锚必须大于等于待发布桌面版本，否则桌面发布会因「适配锚落后」被拒绝。"
      actions={
        <>
          <Button
            variant="outline"
            disabled={remote.status === 'loading' || remote.refreshing}
            onClick={reloadAll}
          >
            <RefreshCwIcon className={remote.refreshing ? 'animate-spin' : undefined} />
            刷新
          </Button>
          <GenerateArtifactButton onDone={reloadAll} variant="outline" />
          {CAPABILITIES.artifactRegister ? (
            <RegisterArtifactButton
              disabledReason={
                snapshot?.desktop.ok && currentPackage(snapshot.desktop.data) === null
                  ? NO_CURRENT_DESKTOP
                  : null
              }
              onDone={reloadAll}
            />
          ) : (
            <CapabilityGap reason="需要管理端登记接口：当前只有构建机机器通道可以登记装配包。">
              <Button disabled>
                <PlusIcon />
                登记装配包
              </Button>
            </CapabilityGap>
          )}
        </>
      }
    />
  );

  if (remote.status === 'forbidden') {
    return (
      <>
        {header}
        <Card>
          <PageForbiddenPanel />
        </Card>
      </>
    );
  }

  return (
    <>
      {header}
      {ready && highestBehind ? (
        <Alert variant="warn" role="alert">
          <TriangleAlertIcon />
          <AlertBody>
            <AlertTitle>适配锚落后于待发布桌面版本</AlertTitle>
            <AlertDescription>
              {`桌面 ${behind.join(' / ')} 等待发布，但最新装配包 ${
                stats.anchorSource
                  ? `${stats.anchorSource.artifactId}@${stats.anchorSource.version}`
                  : '—'
              } 只锚定到 ${anchor ?? '—'}。登记一个锚定 ${highestBehind} 的装配包后，桌面发布会自动解除拦截。`}
            </AlertDescription>
          </AlertBody>
          <AlertAction>
            <Button size="sm" variant="outline" asChild>
              <Link to="/desktop">去登记适配装配包</Link>
            </Button>
          </AlertAction>
        </Alert>
      ) : null}
      <section
        aria-label="装配包关键指标"
        className="grid grid-cols-3 gap-4 max-[900px]:grid-cols-1"
      >
        <MetricCard
          label="已登记版本"
          dot="ok"
          value={count(stats.registered)}
          unit={ready ? '个' : undefined}
          hint={
            !ready
              ? undefined
              : stats.withdrawn > 0
                ? `另 ${stats.withdrawn} 个已撤回，仍可查询`
                : '没有撤回的版本'
          }
          loading={loading}
        />
        <MetricCard
          label="覆盖桌面版本"
          value={count(stats.desktops.length)}
          unit={ready ? '个' : undefined}
          hint={
            !ready
              ? undefined
              : stats.desktops.length > 0
                ? stats.desktops.join(' / ')
                : '已登记装配包未记录适配桌面'
          }
          loading={loading}
        />
        <MetricCard
          label="最新适配锚"
          dot={highestBehind ? 'warn' : 'ok'}
          emphasis={highestBehind ? 'danger' : undefined}
          value={ready ? (anchor ?? '—') : '—'}
          hint={
            !ready
              ? undefined
              : highestBehind
                ? `低于待发布 ${highestBehind}`
                : anchor
                  ? '不低于任何待发布桌面版本'
                  : '无适配锚，桌面发布不按适配锚拦截'
          }
          loading={loading}
        />
      </section>
      <ArtifactListCard
        artifacts={artifacts}
        status={remote.status}
        refreshing={remote.refreshing}
        onRefresh={reloadAll}
        onView={(item) => navigate(artifactDetailPath(item.artifactId, item.version))}
        onWithdraw={setWithdrawing}
        onDelete={setDeleting}
      />
      <WithdrawDialog
        request={withdrawRequest}
        onClose={() => setWithdrawing(null)}
        onDone={reloadAll}
      />
      <DeleteArtifactDialog
        target={deleting}
        onClose={() => setDeleting(null)}
        onDone={reloadAll}
      />
    </>
  );
}
