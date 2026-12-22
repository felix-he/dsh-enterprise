/**
 * @file 官方纳入与下载封装卡
 * @desc 有 downloading 或封装进行中时画出进度条，但没有 taskId：不定态，禁止百分比。
 *   接口待补齐徽标只在这张卡出现一次。空闲时只说明纳入状态，不画进度条。
 * @author TraeCode
 */
import { CapabilityGap } from '@/components/common/CapabilityGap';
import { Timeline, type TimelineStep } from '@/components/common/Timeline';
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardAction,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { CAPABILITIES } from '@/config/capabilities';
import type { DesktopPackage, OfficialLatest } from '@/contracts/desktop';
import type { RemoteStatus } from '@/hooks/useRemoteData';
import { formatActivityTime, formatBytes, formatRecordTime } from '@/lib/format';
import { hashPreview, revisionLabel, sourceLabel } from '@/lib/desktop-view';
import { officialInclusion } from '@/lib/governance';

function stepsFor(pkg: DesktopPackage, official: OfficialLatest | undefined): TimelineStep[] {
  const failed = pkg.status === 'failed';
  const downloading = pkg.status === 'downloading';
  const packaged = pkg.enterprisePath !== null;
  const packaging = pkg.packaging?.inFlight === true;
  const foundMeta = official
    ? `${formatRecordTime(official.official.releaseDate)} 发布${
        hashPreview(official.official.sha512)
          ? `，SHA-512 ${hashPreview(official.official.sha512)}`
          : ''
      }`
    : sourceLabel(pkg.source);
  return [
    { key: 'found', title: '发现版本', meta: foundMeta, state: 'done' },
    {
      key: 'download',
      title: failed ? '下载安装包（失败）' : '下载安装包',
      meta: failed
        ? '下载未完成，可重新纳入官方最新版'
        : downloading
          ? '正在下载，没有百分比'
          : '安装包已登记',
      state: failed || downloading ? 'active' : 'done',
    },
    {
      key: 'pack',
      title: '校验并封装',
      meta: packaged
        ? `修订 ${revisionLabel(pkg.revision) ?? '—'}。发布前仍需适配锚不低于 ${pkg.version}`
        : `完成后仍需登记适配 ${pkg.version} 的装配包才能发布`,
      state: packaged ? 'done' : packaging ? 'active' : 'pending',
    },
  ];
}

export function OfficialTaskCard({
  task,
  official,
  officialStatus,
  listVersions,
}: {
  /** 下载中或封装进行中的那一条；没有则为空，卡上不画进度 */
  task: DesktopPackage | null;
  official: OfficialLatest | undefined;
  officialStatus: RemoteStatus;
  /** 用来判断官方版本是否已在本地登记 */
  listVersions: DesktopPackage[];
}) {
  const unreachable = officialStatus === 'error';
  const forbidden = officialStatus === 'forbidden';
  const version = task?.version ?? official?.official.version;
  const inclusion =
    official && !task
      ? officialInclusion(official, {
          packages: listVersions,
          latestArtifactDesktopVersion: null,
          serverUrl: null,
        })
      : null;

  const title = version
    ? task
      ? `${sourceLabel(task.source)} ${version} · 下载并封装`
      : `官方 ${version}`
    : '官方源';

  const sub = task
    ? `已纳入 · ${formatActivityTime(task.updatedAt)}${
        task.exeSize > 0 ? ` · 登记大小 ${formatBytes(task.exeSize)}` : ''
      }`
    : unreachable
      ? '官方升级源拉取失败'
      : forbidden
        ? '当前账号无权查看官方源'
        : official
          ? `${formatActivityTime(official.checkedAt)} 检查`
          : '正在查询官方最新版';

  return (
    <Card id="official-task" className="scroll-mt-16" aria-labelledby="taskTitle">
      <CardHeader>
        <CardTitle id="taskTitle">{title}</CardTitle>
        <CardDescription>{sub}</CardDescription>
        {task ? (
          <CardAction>
            {CAPABILITIES.taskProgress ? null : (
              <CapabilityGap reason="需要任务进度接口 GET /api/admin/tasks/:id。下载与封装只有列表状态，没有百分比。" />
            )}
            <Badge variant="warn">进行中</Badge>
          </CardAction>
        ) : null}
      </CardHeader>
      <div className="flex flex-col gap-4 p-4">
        {task && !CAPABILITIES.taskProgress ? (
          <>
            <Progress value={null} aria-label="下载与封装进度不可用" />
            <p className="text-xs text-muted-foreground">进度不可用（接口待补齐）</p>
          </>
        ) : null}
        {task ? <Timeline variant="steps" items={stepsFor(task, official)} /> : null}
        {!task && official && inclusion ? (
          <p className="text-sm">
            {inclusion === 'not-included'
              ? `${version} 尚未纳入。纳入后开始下载并自动封装，不会自动切换当前下发。`
              : inclusion === 'failed'
                ? `${version} 纳入失败。重新纳入会再次下载，不会自动发布。`
                : `${version} 已纳入，无需重复发起。`}
          </p>
        ) : null}
        {!task && unreachable ? (
          <p className="text-sm text-muted-foreground">
            暂时不能从官方源纳入。可以稍后刷新，或手动上传历史版本。
          </p>
        ) : null}
      </div>
      <CardFooter>
        <span>
          {officialStatus === 'loading'
            ? '正在检查官方源'
            : unreachable
              ? '官方源不可达'
              : forbidden
                ? '无权查看'
                : '官方源可达'}
        </span>
        <span>{official ? `${formatActivityTime(official.checkedAt)} 更新` : '—'}</span>
      </CardFooter>
    </Card>
  );
}
