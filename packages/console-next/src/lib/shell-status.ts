/**
 * @file 外壳状态推导
 * @desc 由治理快照推导顶栏状态区与侧栏角标（原型 .topbar-right .status ×2 / .nav-count）：
 *   官方源可达 = 官方最新版查询成功，5xx / 网络失败为不可达，4xx 不下结论；阻断数 = 发布阻断（同 deriveReleaseBlockers）；
 *   角标：总览与桌面安装包为阻断数（danger），专家为有待发布草稿的专家数（warn，与 row.draft 同口径），
 *   插件与技能为待发布版本数（warn），
 *   知识库为待装载数（warn）。快照未就绪或对应来源失败时计数为 null（显示「—」）。
 * @author TraeCode
 */
import { ApiError, UnauthorizedError } from '@/api';
import type { NavBadges } from '@/config/nav';
import type { GovernanceSnapshot } from '@/hooks/useGovernanceSnapshot';
import { presetPendingPublishDraft } from '@/lib/catalog-view';
import { deriveReleaseBlockers } from '@/lib/governance';
import type { Preset } from '@/contracts/catalog';

export interface ShellStatus {
  /** null = 未就绪 */
  officialReachable: boolean | null;
  blockers: number | null;
  badges: NavBadges;
}

/** 仅服务端拉取官方 feed 失败（502 / 网络）判为不可达；无权访问或会话失效不下结论 */
function officialReachable(snapshot: GovernanceSnapshot | null): boolean | null {
  if (!snapshot) return null;
  const { official } = snapshot;
  if (official.ok) return true;
  if (official.error instanceof UnauthorizedError) return null;
  if (official.error instanceof ApiError && official.error.status < 500) return null;
  return false;
}

function countDrafts(versions: { status: string }[][]): number {
  return versions.reduce((sum, list) => sum + list.filter((v) => v.status === 'draft').length, 0);
}

function countPresetsWithPendingPublish(presets: Preset[]): number {
  return presets.filter((p) => presetPendingPublishDraft(p.versions) !== null).length;
}

export function deriveShellStatus(snapshot: GovernanceSnapshot | null): ShellStatus {
  const blockers =
    snapshot?.desktop.ok === true ? deriveReleaseBlockers(snapshot.desktop.data).length : null;
  const presetDrafts =
    snapshot?.presets.ok === true ? countPresetsWithPendingPublish(snapshot.presets.data) : null;
  const extensionDrafts =
    snapshot?.extensions.ok === true
      ? countDrafts(snapshot.extensions.data.map((e) => e.versions))
      : null;
  const unloaded =
    snapshot?.vaults.ok === true
      ? snapshot.vaults.data.filter((v) => v.indexedAt === null).length
      : null;

  return {
    officialReachable: officialReachable(snapshot),
    blockers,
    badges: {
      '/overview': { count: blockers, tone: 'danger', label: `${blockers ?? 0} 个发布阻断` },
      '/desktop': { count: blockers, tone: 'danger', label: `${blockers ?? 0} 个待发布版本被拦截` },
      '/presets': { count: presetDrafts, tone: 'warn', label: `${presetDrafts ?? 0} 条待发布` },
      '/extensions': {
        count: extensionDrafts,
        tone: 'warn',
        label: `${extensionDrafts ?? 0} 条待发布`,
      },
      '/kb': { count: unloaded, tone: 'warn', label: `${unloaded ?? 0} 个知识库待装载` },
    },
  };
}
