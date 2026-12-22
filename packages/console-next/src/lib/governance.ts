/**
 * @file 治理态势推导
 * @desc 总览与外壳（顶栏状态区、侧栏角标）共用的纯函数推导，数字只来自当前列表数据，不含操作审计。
 *   发布阻断与 server planPublishAction 同口径：status=pending 的桌面包，企业包产物不在位 → 尚未封装；
 *   版本高于全局最新已登记装配包的适配锚 → 适配锚落后（锚为 null 时 server 放行，此处同样不判阻断）。
 *   封装进行中的待发布包归为待办而非阻断。
 * @author TraeCode
 */
import { cmpSemver } from '@dsh-enterprise/shared/semver';

import type { Artifact } from '@/contracts/artifacts';
import type { Extension, Preset } from '@/contracts/catalog';
import { extensionDisplayName, presetPendingPublishDraft } from '@/lib/catalog-view';
import type { DesktopPackage, DesktopPackageList, OfficialLatest } from '@/contracts/desktop';
import type { Tone } from '@/lib/status';

export interface ReleaseBlocker {
  packageId: string;
  version: string;
  reason: 'behind' | 'unpackaged';
  /** 判定时的适配锚（全局最新已登记装配包的桌面版本） */
  anchor: string | null;
  /** 最近一次封装失败原因（仅 unpackaged） */
  lastError: string | null;
}

export function deriveReleaseBlockers(list: DesktopPackageList): ReleaseBlocker[] {
  const anchor = list.latestArtifactDesktopVersion;
  const blockers: ReleaseBlocker[] = [];
  for (const pkg of list.packages) {
    if (pkg.status !== 'pending') continue;
    if (!pkg.enterprisePath) {
      if (pkg.packaging?.inFlight) continue;
      blockers.push({
        packageId: pkg.id,
        version: pkg.version,
        reason: 'unpackaged',
        anchor,
        lastError: pkg.packaging?.lastError ?? null,
      });
    } else if (anchor !== null && cmpSemver(pkg.version, anchor) > 0) {
      blockers.push({
        packageId: pkg.id,
        version: pkg.version,
        reason: 'behind',
        anchor,
        lastError: null,
      });
    }
  }
  return blockers;
}

export function currentPackage(list: DesktopPackageList): DesktopPackage | null {
  return list.packages.find((pkg) => pkg.isCurrent) ?? null;
}

/** 适配锚来源：最新登记（createdAt 最大）且未撤回的装配包，其 desktopVersion 即锚，与 server 同口径 */
export function latestRegistered(artifacts: Artifact[], skip?: Artifact): Artifact | undefined {
  let latest: Artifact | undefined;
  for (const item of artifacts) {
    if (item.status !== 'registered' || item === skip) continue;
    if (!latest || item.createdAt > latest.createdAt) latest = item;
  }
  return latest;
}

/** 撤回 target 后适配锚的变化；target 不是当前锚来源时返回 null（锚不变） */
export function anchorAfterWithdraw(
  artifacts: Artifact[],
  target: Artifact,
): { from: string | null; to: string | null } | null {
  if (latestRegistered(artifacts) !== target) return null;
  return {
    from: target.desktopVersion,
    to: latestRegistered(artifacts, target)?.desktopVersion ?? null,
  };
}

export type PendingKind = 'preset' | 'plugin' | 'skill';

export interface PendingItem {
  key: string;
  kind: PendingKind;
  id: string;
  name: string;
  version: string;
  submittedBy: string | null;
  createdAt: string;
}

/** 待发布队列：专家只收待发布草稿（每专家至多一条，与列表 row.draft 同口径），扩展仍为全部 draft，按提交时间倒序 */
export function derivePendingQueue(presets: Preset[], extensions: Extension[]): PendingItem[] {
  const items: PendingItem[] = [];
  for (const preset of presets) {
    const v = presetPendingPublishDraft(preset.versions);
    if (!v) continue;
    items.push({
      key: `preset:${preset.presetId}@${v.version}`,
      kind: 'preset',
      id: preset.presetId,
      name: preset.displayName,
      version: v.version,
      submittedBy: v.submittedBy,
      createdAt: v.createdAt,
    });
  }
  for (const ext of extensions) {
    for (const v of ext.versions) {
      if (v.status !== 'draft') continue;
      items.push({
        key: `${ext.type}:${ext.name}@${v.version}`,
        kind: ext.type,
        id: ext.name,
        name: extensionDisplayName(ext),
        version: v.version,
        submittedBy: v.submittedBy?.displayName ?? null,
        createdAt: v.createdAt,
      });
    }
  }
  return items.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

export type OfficialInclusion =
  'not-included' | 'downloading' | 'pending' | 'published' | 'current' | 'failed';

/** 官方最新版在本地登记中的纳入状态 */
export function officialInclusion(
  official: OfficialLatest,
  list: DesktopPackageList,
): OfficialInclusion {
  const pkg = list.packages.find((p) => p.version === official.official.version);
  if (!pkg) return 'not-included';
  if (pkg.isCurrent) return 'current';
  return pkg.status;
}

export interface TodoItem {
  key: string;
  tone: Extract<Tone, 'danger' | 'warn'>;
  title: string;
  desc: string;
  meta?: string;
}

/** 阻断与待办：阻断发布在前，其次是纳入链路上的待处理项 */
export function deriveTodos(list: DesktopPackageList, official: OfficialLatest | null): TodoItem[] {
  const todos: TodoItem[] = deriveReleaseBlockers(list).map((b) =>
    b.reason === 'behind'
      ? {
          key: `behind:${b.packageId}`,
          tone: 'danger',
          title: `桌面 ${b.version} 待发布被适配锚拦截`,
          desc: `最新装配包适配锚为 ${b.anchor ?? '—'}，低于待发布版本；需先登记适配 ${b.version} 的装配包，发布才会放行。`,
          meta: '阻断发布',
        }
      : {
          key: `unpackaged:${b.packageId}`,
          tone: 'danger',
          title: `桌面 ${b.version} 尚未封装`,
          desc: b.lastError
            ? `最近一次封装失败：${b.lastError}`
            : '企业包产物不在位，发布会被拒绝；需先完成企业封装。',
          meta: '阻断发布',
        },
  );
  for (const pkg of list.packages) {
    if (pkg.status === 'pending' && !pkg.enterprisePath && pkg.packaging?.inFlight) {
      todos.push({
        key: `packaging:${pkg.id}`,
        tone: 'warn',
        title: `桌面 ${pkg.version} 封装中`,
        desc: '封装完成后进入可发布状态。',
      });
    } else if (pkg.status === 'downloading') {
      todos.push({
        key: `downloading:${pkg.id}`,
        tone: 'warn',
        title: `官方 ${pkg.version} 正在下载`,
        desc: '下载完成后进入待发布，封装后才能发布。',
      });
    } else if (pkg.status === 'failed') {
      todos.push({
        key: `failed:${pkg.id}`,
        tone: 'warn',
        title: `桌面 ${pkg.version} 下载失败`,
        desc: '不影响当前下发版本；可在桌面安装包页重新纳入。',
      });
    }
  }
  if (official && officialInclusion(official, list) === 'not-included') {
    const current = currentPackage(list);
    todos.push({
      key: `official:${official.official.version}`,
      tone: 'warn',
      title: `官方新版 ${official.official.version} 尚未纳入`,
      desc: `当前下发 ${current?.version ?? '—'}；纳入后进入下载与封装。`,
    });
  }
  return todos;
}

export interface ChangeItem {
  key: string;
  at: string;
  tone: Tone;
  subject: string;
  target: string;
  action: string;
}

/** 最近变更：按实体时间戳推导（提交 / 登记 / 当前下发），倒序取前 limit 条 */
export function deriveRecentChanges(
  input: {
    presets: Preset[];
    extensions: Extension[];
    artifacts: Artifact[];
    desktop: DesktopPackageList;
  },
  limit = 6,
): ChangeItem[] {
  const items: ChangeItem[] = [];
  for (const preset of input.presets) {
    for (const v of preset.versions) {
      items.push({
        key: `preset:${preset.presetId}@${v.version}`,
        at: v.createdAt,
        tone: v.status === 'draft' ? 'warn' : 'neutral',
        subject: '专家',
        target: preset.presetId,
        action: `提交 ${v.version}`,
      });
    }
  }
  for (const ext of input.extensions) {
    for (const v of ext.versions) {
      items.push({
        key: `${ext.type}:${ext.name}@${v.version}`,
        at: v.createdAt,
        tone: v.status === 'draft' ? 'warn' : 'neutral',
        subject: ext.type === 'plugin' ? '插件' : '技能',
        target: ext.name,
        action: `提交 ${v.version}`,
      });
    }
  }
  for (const a of input.artifacts) {
    items.push({
      key: `artifact:${a.artifactId}@${a.version}`,
      at: a.createdAt,
      tone: a.status === 'withdrawn' ? 'danger' : 'ok',
      subject: '装配包',
      target: a.artifactId,
      action: a.status === 'withdrawn' ? `登记 ${a.version}（已撤回）` : `登记 ${a.version}`,
    });
  }
  const current = currentPackage(input.desktop);
  if (current) {
    items.push({
      key: `desktop:${current.id}`,
      at: current.updatedAt,
      tone: 'ok',
      subject: '桌面',
      target: current.version,
      action: '为当前下发版本',
    });
  }
  return items.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, limit);
}
