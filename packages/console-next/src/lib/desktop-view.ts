/**
 * @file 桌面安装包视图模型
 * @desc 纯函数，页面只组装。漂移四态只比较「当前下发 ↔ 最新装配包锚定」；
 *   发布闸与前置检查比较「待发布版本 ↔ 同一个锚定」。两个参照系不得混用。
 *   轮询仅在存在 downloading 或 packaging.inFlight 时需要。
 * @author TraeCode
 */
import { cmpSemver } from '@dsh-enterprise/shared/semver';

import type { DesktopPackage, DesktopPackageList, OfficialLatest } from '@/contracts/desktop';
import { formatBytes } from '@/lib/format';
import { officialInclusion, type OfficialInclusion } from '@/lib/governance';
import type { Tone } from '@/lib/status';

export type DriftKind = 'ok' | 'ahead' | 'behind' | 'unknown';

export type PublishGate = 'ready' | 'behind' | 'unpackaged' | 'packaging';

export type RowAction = 'publish' | 'rollback' | 'retry' | 'repackage' | 'detail';

const SOURCE_LABEL = {
  'official-auto': '官方源',
  'manual-upload': '手动上传',
} as const;

/** 来源只显示中文。未知枚举不把英文原样铺到界面上 */
export function sourceLabel(source: string): string {
  return SOURCE_LABEL[source as keyof typeof SOURCE_LABEL] ?? '—';
}

/** 当前下发相对最新装配包适配锚的位置。任一缺失即为无法判定 */
export function driftKind(current: string | null, anchor: string | null): DriftKind {
  if (!current || !anchor) return 'unknown';
  const order = cmpSemver(current, anchor);
  if (order === 0) return 'ok';
  return order > 0 ? 'ahead' : 'behind';
}

export function driftScaleText(
  current: string | null,
  anchor: string | null,
  kind: DriftKind,
): string {
  const delivered = current ?? '—';
  const anchored = anchor ?? '—';
  if (kind === 'ok')
    return `当前下发 ${delivered} 与最新装配包适配锚 ${anchored} 相同，终端可正常升级。`;
  if (kind === 'ahead')
    return `当前下发 ${delivered} 高于最新装配包适配锚 ${anchored}，装配包还没跟上。`;
  if (kind === 'behind')
    return `最新装配包适配锚 ${anchored} 高于当前下发 ${delivered}，新装终端可能卡住。`;
  return '缺少当前下发或最新装配包适配锚，无法判断是否一致。';
}

/** 第二个参照系：待发布版本 ↔ 锚定。有落后拦截时写明与四态卡不是同一比较 */
export function driftContrast(pending: string | null, anchor: string | null): string {
  if (pending && anchor && cmpSemver(pending, anchor) > 0) {
    return `与发布拦截的区别：发布前置检查比较的是「待发布 ${pending} ↔ 锚定 ${anchor}」，锚定低于待发布版本，因此被「适配锚落后」拦下。两者都以最新装配包锚定为基准，但参照的是不同版本。`;
  }
  if (pending) {
    return `发布前置检查比较的是「待发布 ${pending} ↔ 锚定 ${anchor ?? '—'}」，与上面的「当前下发 ↔ 锚定」不是同一个参照系。`;
  }
  return '发布前置检查比较的是待发布版本与同一个适配锚。当前没有待发布版本。';
}

/** 与 server planPublishAction 同口径；封装进行中单独标出，行内不提供发布 */
export function publishGate(pkg: DesktopPackage, anchor: string | null): PublishGate {
  if (!pkg.enterprisePath) return pkg.packaging?.inFlight ? 'packaging' : 'unpackaged';
  if (anchor !== null && cmpSemver(pkg.version, anchor) > 0) return 'behind';
  return 'ready';
}

export interface ReleaseCheck {
  key: string;
  title: string;
  desc: string;
  tone: Tone;
  passed: boolean;
}

/**
 * 发布前能从列表事实判定的两项。红线扫描没有事前查询接口，不在这里给通过或失败。
 * 适配锚为 null 时与服务端一致：无从判定，不拦。
 */
export function releaseChecks(pkg: DesktopPackage, anchor: string | null): ReleaseCheck[] {
  const packaged = pkg.enterprisePath !== null;
  const behind = anchor !== null && cmpSemver(pkg.version, anchor) > 0;
  return [
    {
      key: 'integrity',
      title: '包完整性',
      desc: packaged ? '企业包产物在位，SHA-512 已登记' : '企业包产物不在位',
      tone: packaged ? 'ok' : 'danger',
      passed: packaged,
    },
    {
      key: 'anchor',
      title: '装配包适配锚',
      desc: behind
        ? `待发布 ${pkg.version} 高于最新锚定 ${anchor} · 拦截原因「适配锚落后」`
        : anchor
          ? `最新锚定 ${anchor}，不低于 ${pkg.version}`
          : '尚无已登记装配包的适配锚，发布时服务端不拦截',
      tone: behind ? 'danger' : 'ok',
      passed: !behind,
    },
  ];
}

/** 待发布里版本号最高的一条，作为前置检查的对象 */
export function pendingCandidate(packages: DesktopPackage[]): DesktopPackage | null {
  const pending = packages.filter((pkg) => pkg.status === 'pending');
  pending.sort((a, b) => cmpSemver(b.version, a.version));
  return pending[0] ?? null;
}

/** 可回退目标：已发布、企业包在位、不是当前下发。版本号从高到低 */
export function rollbackCandidates(packages: DesktopPackage[]): DesktopPackage[] {
  return packages
    .filter((pkg) => pkg.status === 'published' && !pkg.isCurrent && pkg.enterprisePath !== null)
    .sort((a, b) => cmpSemver(b.version, a.version));
}

/** 下载中优先，否则取封装进行中的那一条。没有任务 ID，只能看列表状态 */
export function activeTask(packages: DesktopPackage[]): DesktopPackage | null {
  return (
    packages.find((pkg) => pkg.status === 'downloading') ??
    packages.find((pkg) => pkg.packaging?.inFlight) ??
    null
  );
}

export function needsDesktopPoll(packages: DesktopPackage[]): boolean {
  return packages.some((pkg) => pkg.status === 'downloading' || pkg.packaging?.inFlight === true);
}

/** 失败且该版本就是官方最新版时才能重新纳入；历史失败版本官方 feed 不提供 */
export function canRetryInclude(pkg: DesktopPackage, officialVersion: string | null): boolean {
  return pkg.status === 'failed' && officialVersion !== null && pkg.version === officialVersion;
}

/** 待发布或已发布且封装未在途时可手动重新封装 */
export function canRepackage(pkg: DesktopPackage): boolean {
  if (pkg.packaging?.inFlight) return false;
  return pkg.status === 'pending' || pkg.status === 'published';
}

export function canStartInclude(inclusion: OfficialInclusion): boolean {
  return inclusion === 'not-included' || inclusion === 'failed';
}

export function rowActions(
  pkg: DesktopPackage,
  anchor: string | null,
  officialVersion: string | null,
): RowAction[] {
  const actions: RowAction[] = [];
  if (pkg.status === 'pending') {
    const gate = publishGate(pkg, anchor);
    if (gate === 'ready' || gate === 'behind') actions.push('publish');
  }
  if (pkg.status === 'published' && !pkg.isCurrent && pkg.enterprisePath) actions.push('rollback');
  if (canRetryInclude(pkg, officialVersion)) actions.push('retry');
  if (canRepackage(pkg)) actions.push('repackage');
  actions.push('detail');
  return actions;
}

export function sortByUpdatedDesc(packages: DesktopPackage[]): DesktopPackage[] {
  return [...packages].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

export function hashPreview(value: string | null | undefined): string | null {
  if (!value) return null;
  if (value.length <= 16) return value;
  return `${value.slice(0, 8)}…${value.slice(-4)}`;
}

/** 下载中或体积为 0 的占位不显示大小 */
export function packageSize(pkg: DesktopPackage): string | null {
  if (pkg.status === 'downloading') return null;
  const size = pkg.enterpriseSize ?? pkg.exeSize;
  if (!size) return null;
  return formatBytes(size);
}

export function revisionLabel(revision: number | null): string | null {
  return revision === null ? null : `r${revision}`;
}

export const DESKTOP_DISTRIBUTION_CURRENT = '/downloads/desktop/current';

/** 按版本固定分发路径（匿名下载 permalink） */
export function desktopDistributionVersionPath(version: string): string {
  return `/downloads/desktop/${encodeURIComponent(version)}`;
}

/**
 * 拼绝对分发地址：优先列表 serverUrl（ENTERPRISE_SERVER_URL），否则回退浏览器 origin
 * @returns url 与是否使用了浏览器 origin（未配置烙包地址时终端可能无法访问）
 */
export function distributionUrl(
  serverUrl: string | null,
  origin: string,
  path: string,
): { url: string; usedBrowserOrigin: boolean } {
  const trimmed = serverUrl?.trim();
  const base = (trimmed ? trimmed : origin).replace(/\/+$/, '');
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return {
    url: `${base}${normalizedPath}`,
    usedBrowserOrigin: !trimmed,
  };
}

/** 已发布且企业包在位才可复制按版本链接（待发布等会 404） */
export function canCopyDistribution(pkg: DesktopPackage): boolean {
  return pkg.status === 'published' && pkg.enterprisePath !== null;
}

/** 纳入说明用的官方版本在本地登记中的那一行 */
/** 当前下发卡「生效时间」下的官方纳入一句，不写百分比 */
export function officialActivityHint(
  official: OfficialLatest | null,
  unreachable: boolean,
  list: DesktopPackageList,
): string {
  if (unreachable) return '官方源不可达';
  if (!official) return '';
  const version = official.official.version;
  const inclusion = officialInclusion(official, list);
  if (inclusion === 'current') return `官方 ${version} 即当前下发`;
  if (inclusion === 'downloading') return `官方 ${version} 已纳入，下载中`;
  if (inclusion === 'pending') return `官方 ${version} 已纳入，待发布`;
  if (inclusion === 'published') return `官方 ${version} 已发布`;
  if (inclusion === 'failed') return `官方 ${version} 纳入失败`;
  return `官方 ${version} 尚未纳入`;
}

export function packageOfOfficial(
  list: DesktopPackageList,
  official: OfficialLatest,
): DesktopPackage | undefined {
  return list.packages.find((pkg) => pkg.version === official.official.version);
}
