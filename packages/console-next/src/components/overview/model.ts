/**
 * @file 总览视图模型
 * @desc 把治理快照整理成各卡片直接渲染的数据，并判定页面级四态：
 *   专家 / 扩展 / 桌面包 / 装配包为核心来源，任一失败即整页失败（全部 403 时为无权访问）；
 *   官方最新版、知识库、遥测为附属来源，失败只影响所在卡片。DEV ?state=empty 时按全空数据渲染。
 * @author TraeCode
 */
import { ApiError } from '@/api';
import type { Artifact } from '@/contracts/artifacts';
import type { DesktopPackage, DesktopPackageList, OfficialLatest } from '@/contracts/desktop';
import type { KbVault } from '@/contracts/kb';
import type { GovernanceSnapshot, Settled } from '@/hooks/useGovernanceSnapshot';
import type { ForcedState } from '@/lib/forced-state';
import {
  currentPackage,
  derivePendingQueue,
  deriveRecentChanges,
  deriveReleaseBlockers,
  deriveTodos,
  officialInclusion,
  type ChangeItem,
  type OfficialInclusion,
  type PendingItem,
  type ReleaseBlocker,
  type TodoItem,
} from '@/lib/governance';
import { telemetryView, type TelemetryView } from '@/lib/telemetry';

export type OfficialState =
  | { kind: 'ok'; data: OfficialLatest; inclusion: OfficialInclusion }
  | { kind: 'unreachable' }
  | { kind: 'forbidden' };

export interface OverviewModel {
  pending: PendingItem[];
  presetDrafts: number;
  pluginDrafts: number;
  blockers: ReleaseBlocker[];
  todos: TodoItem[];
  current: DesktopPackage | null;
  anchor: string | null;
  latestArtifact: Artifact | null;
  official: OfficialState;
  /** null = 来源失败 */
  vaults: KbVault[] | null;
  telemetry: TelemetryView[] | null;
  changes: ChangeItem[];
}

export type OverviewState =
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'forbidden' }
  | { kind: 'ready'; model: OverviewModel };

function isForbidden(error: unknown) {
  return error instanceof ApiError && error.status === 403;
}

function officialState(
  settled: Settled<OfficialLatest>,
  desktop: DesktopPackageList,
): OfficialState {
  if (settled.ok) {
    return { kind: 'ok', data: settled.data, inclusion: officialInclusion(settled.data, desktop) };
  }
  return isForbidden(settled.error) ? { kind: 'forbidden' } : { kind: 'unreachable' };
}

const EMPTY_SNAPSHOT: GovernanceSnapshot = {
  presets: { ok: true, data: [] },
  extensions: { ok: true, data: [] },
  desktop: {
    ok: true,
    data: { packages: [], latestArtifactDesktopVersion: null, serverUrl: null },
  },
  official: { ok: false, error: new ApiError('forbidden', 403) },
  artifacts: { ok: true, data: [] },
  vaults: { ok: true, data: [] },
  telemetry: { ok: true, data: [] },
};

export function buildOverview(
  snapshot: GovernanceSnapshot | null,
  forced: ForcedState | null,
): OverviewState {
  if (forced === 'loading') return { kind: 'loading' };
  if (forced === 'error') return { kind: 'error' };
  if (forced === '403') return { kind: 'forbidden' };
  const source = forced === 'empty' ? EMPTY_SNAPSHOT : snapshot;
  if (!source) return { kind: 'loading' };

  const { presets, extensions, desktop, artifacts } = source;
  if (!presets.ok || !extensions.ok || !desktop.ok || !artifacts.ok) {
    const failures = [presets, extensions, desktop, artifacts].filter((s) => !s.ok);
    return failures.every((s) => !s.ok && isForbidden(s.error))
      ? { kind: 'forbidden' }
      : { kind: 'error' };
  }

  const pending = derivePendingQueue(presets.data, extensions.data);
  const official = officialState(source.official, desktop.data);
  return {
    kind: 'ready',
    model: {
      pending,
      presetDrafts: pending.filter((p) => p.kind === 'preset').length,
      pluginDrafts: pending.filter((p) => p.kind !== 'preset').length,
      blockers: deriveReleaseBlockers(desktop.data),
      todos: deriveTodos(desktop.data, official.kind === 'ok' ? official.data : null),
      current: currentPackage(desktop.data),
      anchor: desktop.data.latestArtifactDesktopVersion,
      latestArtifact: artifacts.data.find((a) => a.status === 'registered') ?? null,
      official,
      vaults: source.vaults.ok ? source.vaults.data : null,
      telemetry: source.telemetry.ok ? source.telemetry.data.map(telemetryView) : null,
      changes: deriveRecentChanges({
        presets: presets.data,
        extensions: extensions.data,
        artifacts: artifacts.data,
        desktop: desktop.data,
      }),
    },
  };
}
