/**
 * @file 包装安装器契约层
 * @desc NSIS 静默安装参数契约 + 企业包 zip 布局契约 + 最小引导集契约。
 *   凭据零落包铁律（企业包封装 + 包装安装器）：企业包与物化引导集的输入输出仅允许
 *   下述白名单字段；任何凭据语义字段（api-key/token/password/secret/credential/...）
 *   或白名单外字段一律断言拒绝。凭据一律由用户登录后经 sync 拉取（凭据纪律），
 *   安装器全程不接触凭据。
 * @author felix-he
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// ── NSIS 静默安装参数契约 ──
// 出处一（NSIS 本体）：NSIS User Manual §3.2 Installer Usage——electron-builder 的 Windows
//   安装器即 NSIS 生成，核心参数契约继承 NSIS 本体：
//   /S    静默安装（大小写敏感，必须大写 S）
//   /D=   设置安装目录（$INSTDIR）——必须是命令行最后一个参数；
//         目录值不得含引号（即便路径含空格也不加引号）
// 出处二（electron-builder 官方文档 https://www.electron.build/docs/nsis 及 NsisOptions 接口页）：
//   - 静默运行写作 `/S`（文档原文 "a silent run (`/S`)"）
//   - oneClick 默认 true（一键安装器）；perMachine 默认 false → 默认 per-user 安装
//     （%LOCALAPPDATA%\Programs\<productName>，无需管理员权限）
//   - 卸载注册表键为 `HKCU/HKLM\...\Uninstall\<GUID>`（GUID 由 appId 生成，官方文档明示
//     不可硬编码——探测须按 DisplayName 数据匹配枚举，见 detect.ts）
// 真机安装不在本契约覆盖（289MB 官方 exe 实测留真机验证）。
export const NSIS_SILENT_FLAG = '/S';
export const NSIS_INSTALL_DIR_FLAG = '/D='; // 拼接后形如 /D=D:\Programs\MyApp（最后参数、值无引号）

// ── 企业包 zip 布局契约（解压后；服务端封装 zip entry 名与此对齐）──
// <解压根>/
// ├── setup.exe                    包装安装器（用户唯一入口；SEA 构建缓存仍可称 setup-enterprise.exe）
// └── payload/
//     ├── bootstrap.json           最小引导集（见下）
//     ├── launcher.exe             企业启动器单文件
//     └── official/
//         └── <officialSetupFile>  官方 DSH 安装器（登记 exe 真名 basename）
export const PKG_WRAPPER_ENTRY = 'setup.exe';
export const PKG_PAYLOAD_DIR = 'payload';
export const PKG_OFFICIAL_DIR = 'official';
export const PKG_LAUNCHER_ENTRY = 'launcher.exe';
export const PKG_BOOTSTRAP_FILE = 'bootstrap.json';
export const PKG_LAUNCHER_ZIP_ENTRY = `${PKG_PAYLOAD_DIR}/${PKG_LAUNCHER_ENTRY}`;

// 企业入口快捷方式（用户桌面 .lnk，指向部署后的启动器入口）
export const SHORTCUT_NAME = 'DeepSeek Harness 企业版.lnk';
export const SHORTCUT_DESCRIPTION = 'DSH 企业版入口：登录后自动配置并进入桌面';

// ── 最小引导集契约 ──
// payload/bootstrap.json（企业包封装烙包时写入；安装器读入后物化，落盘形态见 orchestrate.ts）：
//   { "serverUrl", "desktopVersion", "officialSetupFile" }
export const PACKAGE_BOOTSTRAP_FIELDS = [
  'serverUrl',
  'desktopVersion',
  'officialSetupFile',
] as const;
// 物化引导集各文件字段白名单（config.json 与既有 ShellConfig 契约同形；锚文件仅版本锚一项）
export const SHELL_CONFIG_FIELDS = ['serverUrl', 'desktopExePath', 'desktopRuntimeJson'] as const;
export const ANCHOR_FIELDS = ['desktopVersion'] as const;

export interface PackageBootstrap {
  serverUrl: string; // 企业 server 地址（每部署环境一包；非凭据）
  desktopVersion: string; // 桌面版本锚（启动器 pre-sync 版本守卫基准）
  officialSetupFile: string; // official/ 下官方安装器文件名（仅 basename，无路径）
}

/**
 * 解压根 → payload 目录（安装器资源面）
 * @param installRoot setup.exe 所在目录
 * @returns payload 绝对路径
 * @throws Error payload 或 bootstrap 缺失
 */
export function resolvePayloadDir(installRoot: string): string {
  const payloadDir = join(installRoot, PKG_PAYLOAD_DIR);
  const bootstrapPath = join(payloadDir, PKG_BOOTSTRAP_FILE);
  if (!existsSync(bootstrapPath)) {
    throw new Error(
      `企业包布局无效：未找到 ${PKG_PAYLOAD_DIR}/${PKG_BOOTSTRAP_FILE}（${bootstrapPath}）。` +
        '请解压完整企业包后运行 setup.exe。',
    );
  }
  return payloadDir;
}

/**
 * 官方静默安装目标 exe（payload/official/<officialSetupFile>）
 * @param packageDir payload 目录
 * @param bootstrap 包内引导集
 * @returns 官方安装器绝对路径
 */
export function resolveOfficialSetupPath(packageDir: string, bootstrap: PackageBootstrap): string {
  return join(packageDir, PKG_OFFICIAL_DIR, bootstrap.officialSetupFile);
}

/**
 * 凭据零落包断言：字段含凭据语义 → 拒绝；不在白名单 → 拒绝（fail fast，防封装配置面意外扩围）
 * @param fields 待断言的字段名集合
 * @param whitelist 允许字段白名单
 * @throws Error 任一字段命中凭据语义或不在白名单
 */
export function assertNoCredentials(fields: readonly string[], whitelist: readonly string[]): void {
  const banned = /api[-_]?key|token|credential|secret|password|authorization|cookie|session/i;
  const allowed = new Set(whitelist);
  for (const f of fields) {
    if (banned.test(f)) {
      throw new Error(
        `凭据零落包铁律被违反：字段「${f}」属凭据语义，禁止进企业包/引导集（凭据一律登录后 sync 拉取）。`,
      );
    }
    if (!allowed.has(f)) {
      throw new Error(
        `字段「${f}」不在最小引导集白名单 [${whitelist.join(', ')}] 内（烙包内容限最小引导集）。`,
      );
    }
  }
}

/**
 * 读取并校验包内 bootstrap.json（白名单外字段一律拒绝——防企业包封装烙包配置混入凭据/多余字段）
 * @param packageDir payload 目录
 * @returns 最小引导集
 * @throws Error 含白名单外字段或必填字段缺失/为空
 */
export function loadPackageBootstrap(packageDir: string): PackageBootstrap {
  const path = join(packageDir, PKG_BOOTSTRAP_FILE);
  const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  assertNoCredentials(Object.keys(raw), PACKAGE_BOOTSTRAP_FIELDS);
  if (
    typeof raw.serverUrl !== 'string' ||
    raw.serverUrl === '' ||
    typeof raw.desktopVersion !== 'string' ||
    raw.desktopVersion === '' ||
    typeof raw.officialSetupFile !== 'string' ||
    raw.officialSetupFile === ''
  ) {
    throw new Error(
      `${PKG_BOOTSTRAP_FILE} 缺少必填字段 serverUrl / desktopVersion / officialSetupFile（${path}）。`,
    );
  }
  return {
    serverUrl: raw.serverUrl,
    desktopVersion: raw.desktopVersion,
    officialSetupFile: raw.officialSetupFile,
  };
}
