/**
 * @file 总览页
 * @desc 原型 v3/index.html：页头 → 四指标 → 发布链 → 主栅格（左：阻断与待办、待发布队列；右 344px：
 *   知识库、遥测、最近变更），视口 ≤ 1360px 主栅格改单列。数据全部来自治理快照（与外壳角标同源），
 *   「刷新」重拉快照；页面级四态由 buildOverview 判定。原型页头「生产环境」徽标随环境块裁决不实现
 * @author TraeCode
 */
import { useMemo } from 'react';
import { ArrowRightIcon, RefreshCwIcon } from 'lucide-react';
import { Link } from 'react-router-dom';

import { StatePanel } from '@/components/common/StatePanel';
import { PageHeader } from '@/components/layout/PageHeader';
import { buildOverview } from '@/components/overview/model';
import { KbLoadCard } from '@/components/overview/KbLoadCard';
import { OverviewMetrics } from '@/components/overview/OverviewMetrics';
import { PendingQueueCard } from '@/components/overview/PendingQueueCard';
import { RecentChangesCard } from '@/components/overview/RecentChangesCard';
import { ReleaseChainCard } from '@/components/overview/ReleaseChainCard';
import { TelemetryDigestCard } from '@/components/overview/TelemetryDigestCard';
import { TodoCard } from '@/components/overview/TodoCard';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { refreshGovernanceSnapshot, useGovernanceSnapshot } from '@/hooks/useGovernanceSnapshot';
import { readForcedState } from '@/lib/forced-state';

function retry() {
  void refreshGovernanceSnapshot();
}

function CardSkeleton() {
  return (
    <Card>
      <div className="flex flex-col gap-3 p-4">
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} className="h-10" />
        ))}
      </div>
    </Card>
  );
}

export function Overview() {
  const { snapshot, loading } = useGovernanceSnapshot();
  const forced = readForcedState();
  const state = useMemo(() => buildOverview(snapshot, forced), [snapshot, forced]);
  const model = state.kind === 'ready' ? state.model : null;

  const header = (
    <PageHeader
      title="总览"
      desc="这一页回答两件事：有没有被阻断的发布，以及下一步该处理哪里。数字来自当前列表数据，不含操作审计。"
      actions={
        <>
          <Button variant="outline" disabled={loading} onClick={retry}>
            <RefreshCwIcon className={loading ? 'animate-spin' : undefined} />
            刷新
          </Button>
          <Button asChild>
            <Link to="/desktop">
              发版主路径
              <ArrowRightIcon />
            </Link>
          </Button>
        </>
      }
    />
  );

  if (state.kind === 'error' || state.kind === 'forbidden') {
    return (
      <>
        {header}
        <Card>
          {state.kind === 'error' ? (
            <StatePanel
              tone="danger"
              title="加载失败"
              desc="治理数据没有返回，请重试；持续出现请提供请求时间。"
              actions={
                <Button variant="outline" size="sm" onClick={retry}>
                  重试
                </Button>
              }
            />
          ) : (
            <StatePanel
              tone="neutral"
              title="无权访问该页面"
              desc="当前账号无权访问该页面。如需权限，请联系管理员。"
            />
          )}
        </Card>
      </>
    );
  }

  return (
    <>
      {header}
      <OverviewMetrics model={model} />
      <ReleaseChainCard model={model} />
      <div
        className="grid grid-cols-[minmax(0,1fr)_344px] items-start gap-4 max-[1360px]:grid-cols-1"
        aria-busy={loading || undefined}
      >
        <div className="flex min-w-0 flex-col gap-4">
          {model ? (
            <>
              <TodoCard todos={model.todos} />
              <PendingQueueCard items={model.pending} onRetry={retry} />
            </>
          ) : (
            <>
              <CardSkeleton />
              <CardSkeleton />
            </>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          {model ? (
            <>
              <KbLoadCard vaults={model.vaults} onRetry={retry} />
              <TelemetryDigestCard events={model.telemetry} onRetry={retry} />
              <RecentChangesCard changes={model.changes} />
            </>
          ) : (
            <>
              <CardSkeleton />
              <CardSkeleton />
            </>
          )}
        </div>
      </div>
    </>
  );
}
