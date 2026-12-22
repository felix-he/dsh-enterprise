/**
 * @file dsh-ent start 命令
 * @desc DSH_HOME 指向企业 home，feed 收编 + 版本守卫 + KCT / ENTERPRISE_SUBMIT /
 *   ENTERPRISE_EXTENSION_SUBMIT 换发后拉起 Desktop（DSH_HOME 官方通道实证）。
 *   编排原语（annexUpdateFeed / desktopVersionGuard / refreshKct / refreshSubmitToken /
 *   refreshExtensionSubmitToken / launchDesktop）为可编程导出——启动器直接复用，
 *   cmdStart 仅是 CLI 包装，行为/文案/退出码不变。
 * @author felix-he
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { injectCredentialRef, removeCredentialRef } from '@dsh-enterprise/shared';
import { ApiError, mintExtensionSubmitCredential, mintKct, mintSubmitCredential } from './api.js';
import { HOME_DIR, loadConfig, loadSession } from './config.js';
import { sweepStaleDesktopAuthCookies } from './desktop-auth-cookies.js';
import { refreshEnterpriseAccountIdentity } from './enterprise-account.js';
import { requireEnterpriseSnapshotReapplied } from './sync/reapply.js';

export interface AnnexOptions {
  log?: (message: string) => void; // 默认 console.log（CLI 语义）；启动器注入 GUI 状态回调
  warn?: (message: string) => void; // 默认 console.warn
}

/**
 * feed 收编自愈：官方 electron-updater 的 feed url 改写为指向企业 server feed——
 * app-update.yml 为配置数据（非代码），改写即收编：官方升级器整体复用为企业升级器（零 fork），
 * 升级检测/分发/安装全链路归企业托管（与 ③ 层 overlay 同装配哲学）。
 * 文件缺失静默跳过（官方移除该文件时升级器活跃判定关闭，无需收编）；
 * 读/写失败 warn 不阻断启动（版本守卫兜底失配风险）
 * @param cfg 壳配置（serverUrl 拼企业 feed 基址）
 * @param opts 输出通道注入（默认 console；启动器注入 GUI 状态回调）
 */
export function annexUpdateFeed(cfg: ReturnType<typeof loadConfig>, opts?: AnnexOptions): void {
  const log = opts?.log ?? ((m: string) => console.log(m));
  const warn = opts?.warn ?? ((m: string) => console.warn(m));
  const ymlPath = join(dirname(cfg.desktopExePath), 'resources', 'app-update.yml');
  if (!existsSync(ymlPath)) return;
  try {
    // 尾斜杠必填（清单文件名由安装包 app-update.yml 的 channel 决定，企业只改 url）；serverUrl 防御性去尾斜杠
    const feedUrl = `${cfg.serverUrl.replace(/\/+$/, '')}/updates/feeds/win-x64/`;
    const yml = readFileSync(ymlPath, 'utf8');
    if (yml.includes(`url: ${feedUrl}`)) return; // 幂等快路径（已收编）
    if (!/^url: .*$/m.test(yml)) {
      warn(`app-update.yml 缺少 url 行，跳过升级源收编：${ymlPath}`);
      return;
    }
    writeFileSync(ymlPath, yml.replace(/^url: .*$/m, `url: ${feedUrl}`));
    log(`已收编桌面升级源 → ${feedUrl}`);
  } catch (err) {
    warn(`升级源收编失败（不阻断启动，版本守卫兜底）：${(err as Error).message}`);
  }
}

/**
 * 版本守卫结构化错误：message 为 CLI 原文案（cmdStart 打印它，行为不变）；
 * expected/actual 供启动器 GUI 组装面向普通员工的指引文案（gui 语境不出现 dsh-ent 命令）
 */
export class VersionGuardError extends Error {
  constructor(
    public readonly expected: string | null,
    public readonly actual: string | null,
    message: string,
  ) {
    super(message);
    this.name = 'VersionGuardError';
  }
}

/**
 * 版本守卫：home 锚（sync 物化的发行物 build-manifest.json）vs 本机 runtime.json
 * 官方桌面自带 electron-updater 自动升级且无禁用开关，
 * 升级后的新程序不得静默加载企业 home（裁剪面行集与版本强耦合）——失配即硬阻断
 * @param cfg 壳配置（本机 runtime.json 路径来源）
 * @throws VersionGuardError 缺版本锚 / 缺本机版本信息 / 版本失配
 */
export function desktopVersionGuard(cfg: ReturnType<typeof loadConfig>): void {
  const anchorPath = join(HOME_DIR, 'build-manifest.json');
  if (!existsSync(anchorPath)) {
    throw new VersionGuardError(
      null,
      null,
      '企业 home 缺少版本锚（build-manifest.json），请先执行 dsh-ent sync。',
    );
  }
  const anchor = JSON.parse(readFileSync(anchorPath, 'utf8')) as { desktopVersion: string | null };
  if (anchor.desktopVersion === null || anchor.desktopVersion === undefined) return; // 未锁版本的发行物，放行
  if (!existsSync(cfg.desktopRuntimeJson)) {
    throw new VersionGuardError(
      anchor.desktopVersion,
      null,
      `未找到本机 Desktop 版本信息（${cfg.desktopRuntimeJson}），请在 config.json 配置 desktopRuntimeJson。`,
    );
  }
  const local = (
    JSON.parse(readFileSync(cfg.desktopRuntimeJson, 'utf8')) as { desktopVersion?: string }
  ).desktopVersion;
  if (local !== anchor.desktopVersion) {
    throw new VersionGuardError(
      anchor.desktopVersion,
      local ?? '未知',
      `Desktop 版本不匹配：企业发行版要求 ${anchor.desktopVersion}，本机为 ${local ?? '未知'}。
请执行 dsh-ent sync 更新企业发行版；若仍不匹配，请通过应用菜单"检查更新…"获取企业适配版本（升级源已指向企业服务），或联系管理员。`,
    );
  }
}

/**
 * KCT 换发（拉起前刷新注入）：EST 会话 → mintKct → 注入 home 凭据文件。
 * 失败一律不阻断——KB 只是桌面子集能力，桌面无 KCT 仍可启动；
 * token 值绝不进任何 console 输出/日志（凭据纪律）
 * @param cfg 壳配置
 */
export async function refreshKct(cfg: ReturnType<typeof loadConfig>): Promise<void> {
  const session = loadSession();
  if (!session) {
    console.warn('未登录，跳过 KB 凭据换发。');
    return;
  }
  try {
    const { token, vaults } = await mintKct(cfg, session);
    injectKct(join(HOME_DIR, '.credentials.yaml'), token);
    console.log(`KB 凭据就绪：${vaults.length} 个可读知识库。`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      console.warn('KB 凭据换发失败：登录已过期，请重新 dsh-ent login。');
      return;
    }
    console.warn(
      `KB 凭据换发失败：${err instanceof Error ? err.message : String(err)}（不阻断启动）`,
    );
  }
}

/**
 * ENTERPRISE_SUBMIT 换发（专家发包通道；refreshKct 同构）：EST 会话 → mintSubmitCredential →
 * 注入 refs.ENTERPRISE_SUBMIT。失败一律不阻断——发包是发布会话子集能力；start 换发即自愈
 * （凭据过期重跑 start 刷新，无需重启桌面）。未登录提示已由 refreshKct 给出，此处静默返回
 * @param cfg 壳配置
 */
export async function refreshSubmitToken(cfg: ReturnType<typeof loadConfig>): Promise<void> {
  const session = loadSession();
  if (!session) return;
  try {
    const { token } = await mintSubmitCredential(cfg, session);
    injectSubmitToken(join(HOME_DIR, '.credentials.yaml'), token);
    console.log('专家发包凭据（ENTERPRISE_SUBMIT）就绪。');
  } catch (err) {
    if (err instanceof ApiError && err.status === 403) {
      // 同 refreshKct：403 确定无授权即清残留键；网络错误 / 401 保留既有键静默跳过
      removeCredentialRef(join(HOME_DIR, '.credentials.yaml'), 'ENTERPRISE_SUBMIT');
      return;
    }
    if (err instanceof ApiError && err.status === 401) {
      console.warn('发包凭据换发失败：登录已过期，请重新 dsh-ent login。');
      return;
    }
    console.warn(
      `发包凭据换发失败：${err instanceof Error ? err.message : String(err)}（不阻断启动）`,
    );
  }
}

/**
 * ENTERPRISE_EXTENSION_SUBMIT 换发（插件市场提交通道；refreshSubmitToken 同构但无 403 分支——
 * 铸造端点无门禁全员可铸，不存在「无权限」态）：EST 会话 → mintExtensionSubmitCredential → 注入
 * refs.ENTERPRISE_EXTENSION_SUBMIT。失败一律不阻断——插件市场提交是会话子集能力，且一律保留既有键
 * （旧 token 可能仍有效）；start 换发即自愈（凭据过期重跑 start 刷新，无需重启桌面）。
 * 未登录提示已由 refreshKct 给出，此处静默返回
 * @param cfg 壳配置
 */
export async function refreshExtensionSubmitToken(
  cfg: ReturnType<typeof loadConfig>,
): Promise<void> {
  const session = loadSession();
  if (!session) return;
  try {
    const { token } = await mintExtensionSubmitCredential(cfg, session);
    injectCredentialRef(join(HOME_DIR, '.credentials.yaml'), 'ENTERPRISE_EXTENSION_SUBMIT', token);
    console.log('插件市场提交凭据（ENTERPRISE_EXTENSION_SUBMIT）就绪。');
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      console.warn('插件市场提交凭据换发失败：登录已过期，请重新 dsh-ent login。');
      return;
    }
    console.warn(
      `插件市场提交凭据换发失败：${err instanceof Error ? err.message : String(err)}（不阻断启动）`,
    );
  }
}

/**
 * 拉起 Desktop：先清回环上失效的 dsh-auth- cookie（清不掉只警告），再以 DSH_HOME 指向企业 home 启动。
 * detached + stdio ignore——桌面应用独立生命周期，壳退出不影响
 * @param cfg 壳配置（desktopExePath 启动目标）
 */
export function launchDesktop(cfg: ReturnType<typeof loadConfig>): void {
  try {
    const removed = sweepStaleDesktopAuthCookies();
    if (removed > 0) console.log(`已清理 ${removed} 张失效的本机桌面认证 cookie。`);
  } catch (err) {
    console.warn(
      `清理本机桌面认证 cookie 失败（不阻断启动）：${err instanceof Error ? err.message : String(err)}`,
    );
  }
  // 此处不注入轮询抑制 env（DSH_DESKTOP_UPDATE_CHECK_*）：收编后周期轮询打企业 feed，
  // 正是企业发版检测通道（长驻进程官方默认 10 分钟节奏感知新版）；
  // 且抑制对启动首查/手动检查本就无效（实证绕过），注入仅损失通道时效而无防御收益。
  const env = {
    ...process.env,
    DSH_HOME: HOME_DIR,
  };
  const child = spawn(cfg.desktopExePath, [], { env, detached: true, stdio: 'ignore' });
  child.unref();
}

/**
 * 拉起前凭据换发链（KB / 发包 / 插件市场 / 企业账号身份）；失败不阻断 spawn（与 cmdStart 一致）
 * @param cfg 壳配置
 */
export async function refreshDesktopLaunchCredentials(
  cfg: ReturnType<typeof loadConfig>,
): Promise<void> {
  await refreshKct(cfg);
  await refreshSubmitToken(cfg);
  await refreshExtensionSubmitToken(cfg);
  await refreshEnterpriseAccountIdentity(cfg);
}

/**
 * 启动器 launch 步骤：企业快照写回 → 凭据换发 → spawn（不经过版本守卫）
 * @param cfg 壳配置
 */
export async function launchEnterpriseDesktop(cfg: ReturnType<typeof loadConfig>): Promise<void> {
  requireEnterpriseSnapshotReapplied(HOME_DIR);
  await refreshDesktopLaunchCredentials(cfg);
  launchDesktop(cfg);
}

/** CLI start 入口：预检 → 收编 → 版本守卫 → 凭据换发 → 拉起 Desktop */
export async function cmdStart(): Promise<void> {
  const cfg = loadConfig();
  if (!existsSync(cfg.desktopExePath)) {
    console.error(
      `未找到 Desktop：${cfg.desktopExePath}\n请在 ~/.dsh-enterprise/config.json 配置 desktopExePath。`,
    );
    process.exit(1);
  }
  annexUpdateFeed(cfg); // feed 收编先于守卫（守卫阻断时收编同样生效，下次启动即走企业源）
  if (!existsSync(HOME_DIR)) {
    console.error('企业 home 不存在，请先执行 dsh-ent sync。');
    process.exit(1);
  }
  try {
    requireEnterpriseSnapshotReapplied(HOME_DIR);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
  try {
    desktopVersionGuard(cfg);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
  await refreshDesktopLaunchCredentials(cfg);

  launchDesktop(cfg);
  console.log(`DSH 桌面已启动（DSH_HOME=${HOME_DIR}）。`);
}

export { injectCredentialRef, removeCredentialRef } from '@dsh-enterprise/shared';

/** refs.ENTERPRISE_KB 注入（KB 工具插件消费） */
export function injectKct(path: string, kct: string): void {
  injectCredentialRef(path, 'ENTERPRISE_KB', kct);
}

/** refs.ENTERPRISE_SUBMIT 注入（发布专家 preset_submit 消费） */
export function injectSubmitToken(path: string, token: string): void {
  injectCredentialRef(path, 'ENTERPRISE_SUBMIT', token);
}
