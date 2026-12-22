/**
 * @file 桌面页侧栏三张卡
 * @desc 发布前置检查只展示列表能判定的两项，不给红线扫描编造成绩。
 *   官方源同步用 DriftScale，并写明它和待发布拦截是两个参照系。
 *   操作记录在治理审计接口关闭时为空态，不用原型里的假记录。
 * @author TraeCode
 */
import { DriftScale, driftWord } from '@/components/common/DriftScale';
import { CapabilityGap } from '@/components/common/CapabilityGap';
import { EmptyState } from '@/components/common/EmptyState';
import { ListItem } from '@/components/common/ListItem';
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardAction,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { CAPABILITIES } from '@/config/capabilities';
import type { DesktopPackage, OfficialLatest } from '@/contracts/desktop';
import { formatActivityTime } from '@/lib/format';
import {
  driftContrast,
  driftKind,
  driftScaleText,
  pendingCandidate,
  releaseChecks,
} from '@/lib/desktop-view';
import { ClipboardListIcon } from 'lucide-react';

export function PrecheckCard({
  candidate,
  anchor,
}: {
  candidate: DesktopPackage | null;
  anchor: string | null;
}) {
  const checks = candidate ? releaseChecks(candidate, anchor) : [];
  const passed = checks.filter((item) => item.passed).length;
  return (
    <Card aria-labelledby="checkTitle">
      <CardHeader>
        <CardTitle id="checkTitle">发布前置检查</CardTitle>
        <CardDescription>
          {candidate ? `${candidate.version} 能从版本列表判定的结果` : '没有待发布版本'}
        </CardDescription>
      </CardHeader>
      {candidate ? (
        <ul>
          {checks.map((item) => (
            <ListItem
              key={item.key}
              tone={item.tone}
              title={item.title}
              desc={item.desc}
              action={
                <Badge variant={item.passed ? 'ok' : 'danger'}>
                  {item.passed ? '通过' : '未通过'}
                </Badge>
              }
            />
          ))}
        </ul>
      ) : (
        <EmptyState
          title="没有待发布版本"
          desc="纳入或上传的版本进入待发布后，在这里看适配锚会不会拦住发布。"
        />
      )}
      <CardFooter>
        <span>{candidate ? `${passed} / ${checks.length} 通过` : '—'}</span>
        <span>红线扫描在发布时由服务端执行</span>
      </CardFooter>
    </Card>
  );
}

export function DriftCard({
  currentVersion,
  anchor,
  packages,
  official,
  officialUnreachable,
}: {
  currentVersion: string | null;
  anchor: string | null;
  packages: DesktopPackage[];
  official: OfficialLatest | undefined;
  officialUnreachable: boolean;
}) {
  const kind = driftKind(currentVersion, anchor);
  const word = driftWord(kind);
  const pending = pendingCandidate(packages);
  return (
    <Card aria-labelledby="driftTitle">
      <CardHeader>
        <CardTitle id="driftTitle">官方源同步</CardTitle>
        <CardDescription>当前下发与最新装配包适配锚的关系</CardDescription>
        <CardAction>
          <Badge variant={word.tone}>{word.label}</Badge>
        </CardAction>
      </CardHeader>
      <div className="flex flex-col gap-3 p-4">
        <p className="text-xs text-muted-foreground">
          {driftScaleText(currentVersion, anchor, kind)}
        </p>
        <DriftScale value={kind} />
        <p className="text-xs text-muted-foreground">
          {driftContrast(pending?.version ?? null, anchor)}
        </p>
      </div>
      <CardFooter>
        <span>
          {officialUnreachable
            ? '官方源不可达'
            : `官方源可达${official ? ` · ${formatActivityTime(official.checkedAt)} 更新` : ''}`}
        </span>
        <span>刷新后重新判定</span>
      </CardFooter>
    </Card>
  );
}

export function AuditCard() {
  return (
    <Card aria-labelledby="feedTitle">
      <CardHeader>
        <CardTitle id="feedTitle">操作记录</CardTitle>
        <CardDescription>发布、回退与纳入的治理记录</CardDescription>
        {CAPABILITIES.governanceAudit ? null : (
          <CardAction>
            <CapabilityGap reason="需要治理操作审计接口 GET /api/admin/audit" />
          </CardAction>
        )}
      </CardHeader>
      <EmptyState
        icon={ClipboardListIcon}
        title={CAPABILITIES.governanceAudit ? '还没有操作记录' : '操作记录暂不可用'}
        desc={
          CAPABILITIES.governanceAudit
            ? '最近的发布与回退会记在这里。'
            : '治理操作审计接口尚未提供。'
        }
      />
    </Card>
  );
}
