/**
 * @file 当前下发卡
 * @desc 原型 desktop.html「当前下发」：版本、终端覆盖、生效时间。终端覆盖没有接口，值用 — 并在标签旁标一次缺口。
 *   回退只在存在可回退的已发布版本时出现。散列复制完整值，显示截断
 * @author TraeCode
 */
import type { ReactNode } from 'react';

import { CapabilityGap } from '@/components/common/CapabilityGap';
import { CopyableText } from '@/components/common/CopyableText';
import { EmptyState } from '@/components/common/EmptyState';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { CAPABILITIES } from '@/config/capabilities';
import type { DesktopPackage } from '@/contracts/desktop';
import { formatActivityTime } from '@/lib/format';
import { copyDistributionLink } from '@/lib/copy-distribution';
import {
  DESKTOP_DISTRIBUTION_CURRENT,
  hashPreview,
  packageSize,
  revisionLabel,
} from '@/lib/desktop-view';
import { MonitorIcon } from 'lucide-react';

function Metric({
  label,
  value,
  hint,
  loading,
  extra,
}: {
  label: string;
  value: string;
  hint?: string;
  loading: boolean;
  extra?: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <p className="flex items-center gap-1 text-xs text-muted-foreground">
        {label}
        {extra}
      </p>
      {loading ? (
        <Skeleton className="mt-2 h-9 w-16" />
      ) : (
        <p className="mt-2 truncate text-metric font-semibold tracking-[-0.02em] tabular-nums">
          {value}
        </p>
      )}
      {hint && !loading ? (
        <p className="mt-1 truncate text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}

export function CurrentReleaseCard({
  current,
  loading,
  activityHint,
  canRollback,
  serverUrl,
  onView,
  onRollback,
  onGenerate,
}: {
  current: DesktopPackage | null;
  loading: boolean;
  /** 列表 serverUrl；拼分发绝对地址 */
  serverUrl: string | null;
  /** 生效时间下的官方纳入说明，不含百分比 */
  activityHint: string;
  canRollback: boolean;
  onView: (pkg: DesktopPackage) => void;
  onRollback: () => void;
  onGenerate?: () => void;
}) {
  const revision = current ? revisionLabel(current.revision) : null;
  const size = current ? packageSize(current) : null;
  const sha = current?.enterpriseSha512 || current?.exeSha512 || null;

  return (
    <Card aria-labelledby="currentTitle">
      <CardHeader>
        <CardTitle id="currentTitle">当前下发</CardTitle>
        <CardDescription>终端授权指针指向的版本；回退只改指针，不删除包</CardDescription>
        {current ? (
          <CardAction>
            <Badge variant="ok">当前下发</Badge>
          </CardAction>
        ) : null}
      </CardHeader>
      {loading || current ? (
        <>
          <div className="grid grid-cols-3 gap-4 border-b p-4 max-[900px]:grid-cols-1">
            <Metric
              label="版本"
              loading={loading}
              value={current?.version ?? '—'}
              hint={[revision, size].filter(Boolean).join(' · ') || undefined}
            />
            <Metric
              label="终端覆盖"
              loading={loading}
              value="—"
              hint={CAPABILITIES.terminalCoverage ? undefined : '没有终端在线与版本分布'}
              extra={
                CAPABILITIES.terminalCoverage ? null : (
                  <CapabilityGap reason="需要终端覆盖接口 GET /api/admin/terminals/coverage" />
                )
              }
            />
            <Metric
              label="生效时间"
              loading={loading}
              value={current ? formatActivityTime(current.updatedAt) : '—'}
              hint={activityHint || undefined}
            />
          </div>
          <CardFooter>
            <span className="inline-flex min-w-0 items-center gap-1">
              <span className="shrink-0">SHA-512</span>
              {sha ? <CopyableText value={sha} display={hashPreview(sha) ?? sha} mono /> : '—'}
            </span>
            {current ? (
              <span className="flex shrink-0 flex-wrap gap-2">
                {onGenerate ? (
                  <Button variant="default" size="sm" onClick={onGenerate}>
                    生成装配包
                  </Button>
                ) : null}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void copyDistributionLink(serverUrl, DESKTOP_DISTRIBUTION_CURRENT)}
                >
                  复制分发链接
                </Button>
                <Button variant="outline" size="sm" onClick={() => onView(current)}>
                  查看详情
                </Button>
                {canRollback ? (
                  <Button variant="destructive-outline" size="sm" onClick={onRollback}>
                    回退
                  </Button>
                ) : null}
              </span>
            ) : null}
          </CardFooter>
        </>
      ) : (
        <EmptyState
          icon={MonitorIcon}
          title="还没有当前下发"
          desc="发布一个已封装、且适配锚不低于该版本的桌面安装包后，终端才会收到它。"
        />
      )}
    </Card>
  );
}
