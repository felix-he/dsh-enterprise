/**
 * @file 桌面安装包决策层
 * @desc 桌面安装包域的纯决策函数与 current 指针切换：纳入/发布/回退/清理的幂等与边界判定（纯函数，
 *   便于单测覆盖）、手工上传 ymlData 生成、发布与回退共用的 current 指针换指（事务保证无空窗）、
 *   回退知情提示文案。
 * @author felix-he
 */
import { and, eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { desktopPackages } from '../db/schema.js';
import { DESKTOP_FEED_CHANNEL_STABLE } from '@dsh-enterprise/shared';
import { cmpSemver } from '../updates/routes.js';

export const PLATFORM = 'win-x64'; // 仅 win-x64（表结构 varchar 预留多平台）

/** 纳入决策结果（planIncludeAction 返回值） */
export type IncludePlan =
  | { kind: 'bad-version'; latestVersion: string }
  | { kind: 'idempotent'; status: 'downloading' | 'pending' | 'published' }
  | { kind: 'start'; mode: 'insert' | 'update'; version: string };

/**
 * 纳入决策（纯函数，便于单测覆盖幂等三查）
 *
 * 无半登记（.part 临时文件 + 失败反向清理）、失败可重试（failed/陈旧 downloading 复位重下）、重复纳入幂等。
 * @param input 纳入判定输入（请求版本、官方最新版、登记行状态、在途标记）
 * @returns 纳入计划（bad-version / idempotent / start）
 */
export function planIncludeAction(input: {
  requestedVersion: string | null;
  latestVersion: string;
  rowStatus: 'downloading' | 'pending' | 'published' | 'failed' | null;
  inFlight: boolean;
}): IncludePlan {
  const requested = input.requestedVersion?.trim() ?? '';
  if (requested && requested !== input.latestVersion) {
    // 官方 feed 只暴露最新版单值（不留历史 yml）→ 自动纳入仅支持最新版，历史版本走手工上传
    return { kind: 'bad-version', latestVersion: input.latestVersion };
  }
  if (input.rowStatus === 'pending' || input.rowStatus === 'published') {
    return { kind: 'idempotent', status: input.rowStatus }; // 已登记不重复下载
  }
  if (input.rowStatus === 'downloading' && input.inFlight) {
    return { kind: 'idempotent', status: 'downloading' }; // 同版本下载在途
  }
  // failed（可重试）/ 陈旧 downloading（重启后无在途任务）/ 无行 → 发起下载；行已存在则复位重下
  return {
    kind: 'start',
    mode: input.rowStatus ? 'update' : 'insert',
    version: requested || input.latestVersion,
  };
}

/**
 * 手工上传 ymlData 生成（手工上传通道：管理员不手写 yml，系统从 exe 实算生成）
 *
 * channel 固定 stable（feed 收编基座语义）；files[].url = 落盘文件名（相对名，feed 登记驱动渲染语义）；
 * publisherName 从既有登记继承（历史手工 yml 有值则延续），无则省略。
 * @param input 上传事实（版本、落盘文件名、指纹、体积、时间、继承的发布者名）
 * @returns 登记用 ymlData
 */
export function buildManualYmlData(input: {
  version: string;
  fileName: string;
  sha512: string;
  size: number;
  releaseDate: string;
  publisherName: string | null;
}): Record<string, unknown> {
  const data: Record<string, unknown> = {
    version: input.version,
    path: input.fileName,
    files: [{ url: input.fileName, sha512: input.sha512, size: input.size }],
    sha512: input.sha512,
    size: input.size,
    releaseDate: input.releaseDate,
    channel: DESKTOP_FEED_CHANNEL_STABLE,
  };
  if (input.publisherName) data.publisherName = input.publisherName;
  return data;
}

/** 发布决策结果（planPublishAction 返回值） */
export type PublishPlan =
  | { kind: 'not-registered' }
  | { kind: 'unpackaged' }
  | { kind: 'behind'; artifactDesktopVersion: string }
  | { kind: 'publish' };

/**
 * 发布决策（纯函数，便于单测覆盖边界与 behind 拦截）
 *
 * not-registered（404）/ unpackaged（409：permalink 需指向企业包产物，未封装不可发布）/
 * behind（409：包版本超出最新 registered 发行物 desktopVersion——发布后新装/升级用户将无适配
 * 发行物可 sync（sync 按发行物 desktopVersion 严格匹配），须先登记适配发行物）/ publish（放行）。
 * @param input 发布判定输入（登记/封装事实、包版本、最新 registered 发行物适配的桌面版本）
 * @returns 发布计划（not-registered / unpackaged / behind / publish）
 */
export function planPublishAction(input: {
  registered: boolean;
  packaged: boolean; // enterprisePath 非空（企业包产物在位）
  version: string;
  artifactDesktopVersion: string | null; // null = 无 registered 发行物/清单不可读 → 无从判定，放行
}): PublishPlan {
  if (!input.registered) return { kind: 'not-registered' };
  if (!input.packaged) return { kind: 'unpackaged' };
  if (
    input.artifactDesktopVersion != null &&
    cmpSemver(input.version, input.artifactDesktopVersion) > 0
  ) {
    return { kind: 'behind', artifactDesktopVersion: input.artifactDesktopVersion };
  }
  return { kind: 'publish' };
}

/**
 * 装配包版本自增（一键登记适配装配包用）：同 artifactId 最新已登记版本补丁位 +1
 * @param latest 最新已登记版本；null = 无历史登记
 * @returns 新版本号（无历史为 0.1.0；预发布后缀被剥离，如 0.2.4-rc.1 → 0.2.5）
 */
export function nextArtifactVersion(latest: string | null): string {
  if (latest === null) return '0.1.0';
  // 取主三段数字（剥预发布后缀）；非法主段按 0 防御（不入库校验：正常调用方为已登记 semver 行）
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(latest);
  const [major = 0, minor = 0, patch = 0] = (m ?? []).slice(1).map(Number);
  return `${major}.${minor}.${patch + 1}`;
}

/** 回退决策结果（planRollbackAction 返回值） */
export type RollbackPlan =
  | { kind: 'not-registered' }
  | { kind: 'not-published'; status: string }
  | { kind: 'unpackaged' }
  | { kind: 'rollback' };

/**
 * 回退决策（纯函数）：仅可指回已登记且已封装的 published 版本（回退不是发布——不做 behind 拦截，
 * 回退本身即知情的 behind 态；已升用户不可降，见路由响应知情提示）
 * @param input 回退判定输入（登记事实、登记行状态、封装事实）
 * @returns 回退计划（not-registered / not-published / unpackaged / rollback）
 */
export function planRollbackAction(input: {
  registered: boolean;
  status: string | null;
  packaged: boolean;
}): RollbackPlan {
  if (!input.registered) return { kind: 'not-registered' };
  if (input.status !== 'published') return { kind: 'not-published', status: input.status ?? '' };
  if (!input.packaged) return { kind: 'unpackaged' };
  return { kind: 'rollback' };
}

/** 手动清理决策结果（planDeleteAction 返回值） */
export type DeletePlan = { kind: 'not-registered' } | { kind: 'current' } | { kind: 'delete' };

/**
 * 手动清理决策（纯函数）：current 行不可删（恒定链接与 feed 即刻失去指向，先回退再删）；
 * 行不存在 404（重复删除语义：已清理完毕）
 * @param input 清理判定输入（登记事实、是否 current 行）
 * @returns 清理计划（not-registered / current / delete）
 */
export function planDeleteAction(input: { registered: boolean; isCurrent: boolean }): DeletePlan {
  if (!input.registered) return { kind: 'not-registered' };
  if (input.isCurrent) return { kind: 'current' };
  return { kind: 'delete' };
}

/**
 * current 指针换指（发布与回退共用）：事务内清旧 current → 指新行并置 published。
 * 事务保证失败回滚保住旧 current（feed/permalink 不出现无 current 空窗）；先清后指规避
 * partial unique index（desktop_packages_current_uq）语句内冲突；重发布/重回退当前版本幂等。
 * @param version 目标版本
 */
export async function switchCurrentPointer(version: string): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .update(desktopPackages)
      .set({ isCurrent: false, updatedAt: new Date() })
      .where(and(eq(desktopPackages.platform, PLATFORM), eq(desktopPackages.isCurrent, true)));
    await tx
      .update(desktopPackages)
      .set({ isCurrent: true, status: 'published', updatedAt: new Date() })
      .where(and(eq(desktopPackages.version, version), eq(desktopPackages.platform, PLATFORM)));
  });
}

/** 回退知情提示（发布与 current 指针的回退场景：console 呈现用） */
export const ROLLBACK_NOTICE =
  '回退仅保护尚未升级到新版的用户（恒定链接与客户端升级通道已改发该版本）；已升级到新版的用户无法降级' +
  '（升级器无降级能力），如遇问题只能通过发布更新的版本向前修复。';
