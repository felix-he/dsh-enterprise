/**
 * @file 云 home 列表展示辅助
 * @desc 进程状态中文词与账号行合并 home 登记。
 * @author TraeCode
 */
import { cmpSemver } from '@dsh-enterprise/shared/semver';

import type { Account } from '@/contracts/accounts';
import type {
  CloudHomeStatus,
  CloudHomeView,
  CloudHomeInstalledPlugin,
} from '@/contracts/cloud-homes';
import { ApiError } from '@/api';
import { cloudHomeStartFailureMessage } from '@/lib/cloud-home-start-failure';

export { CLOUD_HOME_START_FAILURE } from '@/lib/cloud-home-start-failure';
import type { Extension } from '@/contracts/catalog';
import type { DesktopPackage } from '@/contracts/desktop';
import type { StatusWord } from '@/lib/status';

export const CLOUD_HOME_STATUS: Record<CloudHomeStatus, StatusWord> = {
  running: { label: '在跑', tone: 'ok' },
  stopped: { label: '已停', tone: 'neutral' },
  'start-failed': { label: '拉起失败', tone: 'danger' },
};

/** status 为 running 且入口未就绪时的展示词（不是进程状态枚举） */
export const CLOUD_HOME_STARTING: StatusWord = { label: '启动中', tone: 'warn' };

/** 未开通时的展示词（不是进程状态枚举） */
export const CLOUD_HOME_UNPROVISIONED: StatusWord = { label: '未开通', tone: 'warn' };

/** 列表状态列：running 且未读到日志令牌时显示启动中 */
export function cloudHomeProcessStatusWord(home: CloudHomeView): StatusWord {
  if (home.status === 'running' && home.entryReady !== true) {
    return CLOUD_HOME_STARTING;
  }
  return CLOUD_HOME_STATUS[home.status];
}

/** 任一 home 仍在启动中时列表需短轮询 */
export function needsCloudHomePoll(homes: CloudHomeView[]): boolean {
  return homes.some((home) => home.status === 'running' && home.entryReady !== true);
}

/** 开通或拉起未进入 running 时抛 409，供 DangerConfirm 留在对话框内 */
export function assertCloudHomeRunning(view: CloudHomeView): CloudHomeView {
  if (view.status === 'running') return view;
  if (view.status === 'stopped' && !view.startFailure) {
    throw new ApiError('进程未在跑', 409, { error: 'home_not_running' });
  }
  const code = view.startFailure ?? 'run_failed';
  throw new ApiError(cloudHomeStartFailureMessage(code), 409, { error: code });
}

export interface CloudHomeAccountRow {
  username: string;
  displayName: string | null;
  disabled: boolean;
  home: CloudHomeView | null;
}

/**
 * 将账号列表与 home 列表按 username 合并
 */
export function mergeAccountsWithHomes(
  accounts: Account[],
  homes: CloudHomeView[],
): CloudHomeAccountRow[] {
  const byUser = new Map(homes.map((h) => [h.username, h]));
  return accounts
    .map((a) => ({
      username: a.username,
      displayName: a.displayName,
      home: byUser.get(a.username) ?? null,
      disabled: a.disabled,
    }))
    .sort((a, b) => a.username.localeCompare(b.username));
}

/**
 * 取桌面列表里已发布版本号（降序）
 */
export function publishedDesktopVersions(packages: DesktopPackage[]): string[] {
  return packages
    .filter((p) => p.status === 'published')
    .map((p) => p.version)
    .sort((a, b) => cmpSemver(b, a));
}

/**
 * 市场目录里全部插件条目（含未发布，用于识别已装市场插件）
 */
export function catalogPluginEntries(extensions: Extension[]): Extension[] {
  return extensions.filter((e) => e.type === 'plugin').sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * 将磁盘扫描结果收窄为目录里 type 为 plugin 的条目名
 */
export function filterInstalledCatalogPlugins(
  installed: CloudHomeInstalledPlugin[],
  catalog: Extension[],
): CloudHomeInstalledPlugin[] {
  const names = new Set(catalogPluginEntries(catalog).map((e) => e.name));
  return installed.filter((p) => names.has(p.name));
}
