/**
 * @file 包装安装器编排
 * @desc 静默装官方 exe → 部署企业启动器 → 物化最小引导集 → 建企业入口快捷方式。
 *   纯编排、参数化（执行器/探测器/落位均可注入），供服务端企业包封装调用与单元测试桩替。
 *   官方版归编：机器已有官方版（含用户自装任意版本/位置）时 NSIS 静默覆盖安装——
 *   按注册表记录的原位置就地覆盖。用户数据无损的根据：企业 DSH_HOME（~/.dsh-enterprise）
 *   与官方安装目录物理隔离，覆盖安装只动安装目录，DSH_HOME 天然不受影响。
 *   凭据零落包：编排输入（PackageBootstrap）与全部落盘产物字段仅限 contract.ts 白名单，
 *   无任何凭据字段；各落盘前逐一断言（assertNoCredentials）。
 * @author felix-he
 */
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { SHELL_DIR, type ShellConfig } from '../config.js';
import {
  ANCHOR_FIELDS,
  assertNoCredentials,
  loadPackageBootstrap,
  NSIS_INSTALL_DIR_FLAG,
  NSIS_SILENT_FLAG,
  PKG_LAUNCHER_ENTRY,
  resolveOfficialSetupPath,
  SHORTCUT_DESCRIPTION,
  SHORTCUT_NAME,
  SHELL_CONFIG_FIELDS,
  type PackageBootstrap,
} from './contract.js';
import { detectInstalledDesktop, type DesktopPaths } from './detect.js';
import { createShortcut, resolveDesktopDir } from './shortcut.js';

export type SetupExecutor = (exe: string, args: string[]) => Promise<number>;

/**
 * 默认执行器：spawn 静默安装并等待退出码（/S 全程无 UI；失败以非零退出码显式抛出）。
 * 导出供启动器升级编排复用（分步升级场景 B 就地覆盖安装走同一 NSIS 执行通道）
 */
export const spawnOfficialSetup: SetupExecutor = (exe, args) =>
  new Promise((resolve, reject) => {
    const child = spawn(exe, args, { stdio: 'ignore', windowsHide: true });
    child.on('error', reject);
    child.on('exit', (code) => resolve(code ?? -1));
  });

export interface InstallOptions {
  packageDir: string; // payload 目录（布局契约见 contract.ts）
  shellDir?: string; // 默认 SHELL_DIR（~/.dsh-enterprise）
  launcherDir?: string; // 启动器部署目标；默认 %LOCALAPPDATA%\Programs\DeepSeek Harness Enterprise
  installDir?: string; // 官方安装目录（可选；缺省=官方 per-user 默认语义，不传 /D）
  skipSetup?: boolean; // 跳过官方安装（官方已就位/重放物化）
  execSetup?: SetupExecutor; // 官方安装器执行器（默认真实 spawn；测试注入桩）
  detector?: () => DesktopPaths | null; // 桌面位置探测器（默认 detectInstalledDesktop；测试注入桩）
  shortcut?: false | { desktopDir?: string }; // false=不建；默认用户桌面
}

export interface InstallResult {
  setupExitCode: number | null; // null = 未执行（skipSetup）
  launcherDir: string;
  shellDir: string;
  configPath: string;
  anchorPath: string; // <shellDir>/bootstrap.json
  homeDir: string; // <shellDir>/home（DSH_HOME 骨架）
  shortcutPath?: string;
}

/** 启动器默认部署目录（%LOCALAPPDATA%\Programs\DeepSeek Harness Enterprise） */
export function defaultLauncherDir(): string {
  const local = process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local');
  return join(local, 'Programs', 'DeepSeek Harness Enterprise');
}

/**
 * 步骤 1：静默执行官方 exe（机器已有安装 → NSIS 按注册表原位静默覆盖 = 官方版归编，见文件头注）
 * @param setupExe 官方安装器 exe 路径
 * @param installDir 官方安装目录；undefined 走官方 per-user 默认位置
 * @param execSetup 安装器执行器（注入）
 * @returns 官方安装器退出码
 * @throws Error 退出码非零（静默安装失败）
 */
export async function installOfficialSilently(
  setupExe: string,
  installDir: string | undefined,
  execSetup: SetupExecutor,
): Promise<number> {
  // 默认不传 /D：全新安装走官方 per-user 默认位置；已有安装按注册表原位置就地覆盖
  // （强制传 /D 反而可能制造双安装）。/D 契约：必须最后一个参数、值不含引号（含空格也不加）。
  const args =
    installDir === undefined
      ? [NSIS_SILENT_FLAG]
      : [NSIS_SILENT_FLAG, `${NSIS_INSTALL_DIR_FLAG}${installDir}`];
  const code = await execSetup(setupExe, args);
  if (code !== 0) throw new Error(`官方 DSH 静默安装失败（退出码 ${code}）。`);
  return code;
}

/**
 * 步骤 2：部署企业启动器（payload 内单文件 launcher.exe → 部署目录；目录清空重建防残留）
 * @param launcherSrc payload/launcher.exe 绝对路径
 * @param toDir 部署目标目录
 * @throws Error 包内缺少启动器 exe
 */
export function deployLauncherExe(launcherSrc: string, toDir: string): void {
  if (!existsSync(launcherSrc)) throw new Error(`企业包缺少启动器：${launcherSrc}`);
  rmSync(toDir, { recursive: true, force: true });
  mkdirSync(toDir, { recursive: true });
  cpSync(launcherSrc, join(toDir, PKG_LAUNCHER_ENTRY));
}

/**
 * 步骤 3：物化最小引导集（serverUrl + DSH_HOME 骨架 + 桌面版本锚）——启动器按此契约读取：
 *   <shellDir>/config.json     { serverUrl, desktopExePath, desktopRuntimeJson }（与 loadConfig 完全兼容）
 *   <shellDir>/home/           DSH_HOME 骨架（空目录；发行物内容一律登录后 sync 物化，引导集不含）
 *   <shellDir>/bootstrap.json  { desktopVersion }（包烙桌面版本锚：启动器 pre-sync 守卫用；
 *                              sync 后由 home/build-manifest.json 接管，与 start 既有版本锚语义衔接）
 * 合并纪律：serverUrl 归编以企业包为准；desktop 路径以探测为准，探测失败保留既有 config 值（不猜路径）
 * @param shellDir 壳根目录
 * @param bootstrap 包内最小引导集
 * @param detected 探测到的桌面路径；null 表示未探测到
 * @returns 物化产物路径（config.json / bootstrap.json / home 目录）
 */
export function materializeBootstrap(
  shellDir: string,
  bootstrap: PackageBootstrap,
  detected: DesktopPaths | null,
): { configPath: string; anchorPath: string; homeDir: string } {
  mkdirSync(shellDir, { recursive: true });
  const configPath = join(shellDir, 'config.json');
  // 既有 config.json（CLI 老用户）合并：白名单外的杂字段随重写丢弃（最小引导集纪律）
  let existing: Partial<ShellConfig> = {};
  if (existsSync(configPath)) {
    try {
      existing = JSON.parse(readFileSync(configPath, 'utf8')) as Partial<ShellConfig>;
    } catch {
      existing = {}; // 解析失败视作无既有配置，整体重写
    }
  }
  const merged: ShellConfig = {
    serverUrl: bootstrap.serverUrl,
    desktopExePath: detected?.desktopExePath ?? existing.desktopExePath ?? '',
    desktopRuntimeJson: detected?.desktopRuntimeJson ?? existing.desktopRuntimeJson ?? '',
  };
  assertNoCredentials(Object.keys(merged), SHELL_CONFIG_FIELDS);
  writeFileSync(configPath, `${JSON.stringify(merged, null, 2)}\n`, 'utf8'); // Node fs 写出，LF 行尾

  const homeDir = join(shellDir, 'home');
  mkdirSync(homeDir, { recursive: true });

  // 桌面版本锚（独立于 home/build-manifest.json——后者归 sync 所有，pre-sync 缺失正是「先 sync」闸门）
  const anchorPath = join(shellDir, 'bootstrap.json');
  const anchor = { desktopVersion: bootstrap.desktopVersion };
  assertNoCredentials(Object.keys(anchor), ANCHOR_FIELDS);
  writeFileSync(anchorPath, `${JSON.stringify(anchor, null, 2)}\n`, 'utf8');

  return { configPath, anchorPath, homeDir };
}

/**
 * 全链编排（顺序固定：装官方 → 部署启动器 → 探测桌面 → 物化引导集 → 建快捷方式）
 * @param opts 安装选项（packageDir 必填，其余可注入/缺省）
 * @returns 安装结果（各落盘产物路径与官方安装器退出码）
 * @throws Error 任一步失败（缺官方安装器、静默安装非零退出码、缺启动器目录等）
 */
export async function runEnterpriseInstall(opts: InstallOptions): Promise<InstallResult> {
  const shellDir = opts.shellDir ?? SHELL_DIR;
  const launcherDir = opts.launcherDir ?? defaultLauncherDir();
  const bootstrap = loadPackageBootstrap(opts.packageDir); // 含凭据零落包断言

  // 1. 静默安装官方 exe（归编语义见文件头注）
  let setupExitCode: number | null = null;
  if (!opts.skipSetup) {
    const setupExe = resolveOfficialSetupPath(opts.packageDir, bootstrap);
    if (!existsSync(setupExe)) throw new Error(`企业包缺少官方安装器：${setupExe}`);
    console.log('[1/4] 静默安装官方 DSH 桌面…');
    setupExitCode = await installOfficialSilently(
      setupExe,
      opts.installDir,
      opts.execSetup ?? spawnOfficialSetup,
    );
  } else {
    console.log('[1/4] 跳过官方安装（--skip-setup）。');
  }

  // 2. 部署企业启动器
  console.log(`[2/4] 部署企业启动器 → ${launcherDir}`);
  deployLauncherExe(join(opts.packageDir, PKG_LAUNCHER_ENTRY), launcherDir);

  // 3. 探测桌面安装位置 → 物化最小引导集
  const detected = (opts.detector ?? detectInstalledDesktop)();
  if (detected)
    console.log(`[3/4] 物化最小引导集 → ${shellDir}（桌面已探测：${detected.desktopExePath}）`);
  else
    console.warn(
      `[3/4] 物化最小引导集 → ${shellDir}（警告：未探测到本机桌面安装位置，desktopExePath 留空待补）。`,
    );
  const materialized = materializeBootstrap(shellDir, bootstrap, detected);

  // 4. 企业入口快捷方式（指向启动器入口；重建覆盖，幂等）
  let shortcutPath: string | undefined;
  if (opts.shortcut !== false) {
    const desktopDir = opts.shortcut?.desktopDir ?? resolveDesktopDir();
    shortcutPath = join(desktopDir, SHORTCUT_NAME);
    console.log(`[4/4] 创建企业入口快捷方式 → ${shortcutPath}`);
    createShortcut(
      shortcutPath,
      join(launcherDir, PKG_LAUNCHER_ENTRY),
      launcherDir,
      SHORTCUT_DESCRIPTION,
    );
  } else {
    console.log('[4/4] 跳过快捷方式。');
  }

  console.log(
    `安装完成：官方桌面${setupExitCode === null ? '（沿用既有）' : ''}就位，启动器/引导集/入口已部署。` +
      `即将自动打开企业启动器（也可从桌面「${SHORTCUT_NAME}」进入）。`,
  );

  const result: InstallResult = { setupExitCode, launcherDir, shellDir, ...materialized };
  if (shortcutPath !== undefined) result.shortcutPath = shortcutPath;
  return result;
}
