/**
 * @file 壳配置与会话持久化
 * @desc ~/.dsh-enterprise/（独立于用户个人 ~/.dsh）：config.json（用户/安装器配置一次）、
 *   session.json（登录态）、trusted-keys.json（验签公钥信任集）。
 * @author felix-he
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// 壳根目录：默认 ~/.dsh-enterprise；DSH_ENT_DIR 可覆盖（测试隔离/便携部署/多环境）
export const SHELL_DIR = process.env.DSH_ENT_DIR ?? join(homedir(), '.dsh-enterprise');
export const HOME_DIR = join(SHELL_DIR, 'home'); // 企业 DSH_HOME（独立于个人 ~/.dsh）
export const CONFIG_PATH = join(SHELL_DIR, 'config.json'); // 导出供启动器预检（GUI 无控制台，缺失须弹窗指引）
const SESSION_PATH = join(SHELL_DIR, 'session.json');
const KEYS_PATH = join(SHELL_DIR, 'trusted-keys.json');

// 内置初始信任锚（本地起锚为密码学必然；在线信任集经 entitlement 合并，轮换无需发版）
const ANCHOR_PUBLIC_KEY = readFileSync(
  fileURLToPath(new URL('./assets/public.pem', import.meta.url)),
  'utf8',
);

export interface ShellConfig {
  serverUrl: string;
  desktopExePath: string; // Desktop 安装路径（start 拉起用）
  desktopRuntimeJson: string; // Desktop runtime.json 路径（sync 强校验版本用）
}

export interface Session {
  token: string;
  expiresAt: string;
  // 登录身份（身份切换判定依据）：home 凭据文件为机器级作用域，换账号登录时以此判定清除
  // 上一账号的凭据键。旧格式 session.json 无此字段 = 未知身份，比较时自然不等（视为切换）
  username: string;
}

export interface TrustedKeys {
  keys: string[]; // PEM 列表（keyId 识别）
}

function readJson<T>(path: string): T | null {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch {
    return null;
  }
}

/**
 * 安装根 → 标准桌面文件相对位（探测共用推导；真机形态经升级演练实证）
 * @param root 桌面安装根目录
 * @returns 桌面 exe 与 runtime.json 的标准路径
 */
export function desktopPathsFromInstallRoot(
  root: string,
): Pick<ShellConfig, 'desktopExePath' | 'desktopRuntimeJson'> {
  return {
    desktopExePath: join(root, 'DeepSeek Harness.exe'),
    desktopRuntimeJson: join(root, 'resources', 'runtime', 'primary-runtime', 'runtime.json'),
  };
}

/**
 * DSH 桌面标准安装位置探测（未命中返回 null 交上层兜底；包装安装器的注册表兜底见 installer/detect.ts）
 * @returns 标准候选位命中的桌面路径；未命中返回 null
 */
export function detectDesktop(): Pick<ShellConfig, 'desktopExePath' | 'desktopRuntimeJson'> | null {
  const candidates = [
    join(homedir(), 'AppData', 'Local', 'Programs', 'DeepSeek Harness'), // 用户级安装
    'C:\\Program Files\\DeepSeek Harness', // 系统级安装
  ];
  for (const root of candidates) {
    const paths = desktopPathsFromInstallRoot(root);
    if (existsSync(paths.desktopExePath)) return paths;
  }
  return null;
}

/**
 * 读取壳配置：缺失时生成探测预填的模板文件并退出（指引确认 serverUrl）；字段不全直接退出
 * @returns 校验通过的壳配置
 */
export function loadConfig(): ShellConfig {
  if (!existsSync(CONFIG_PATH)) {
    mkdirSync(SHELL_DIR, { recursive: true });
    const detected = detectDesktop();
    const template: ShellConfig = {
      serverUrl: 'http://127.0.0.1:3000',
      ...(detected ?? { desktopExePath: '', desktopRuntimeJson: '' }),
    };
    writeFileSync(CONFIG_PATH, `${JSON.stringify(template, null, 2)}\n`, 'utf8');
    console.error(
      `已生成配置模板：${CONFIG_PATH}` +
        (detected
          ? '\n已探测并预填 DSH 桌面安装路径，请确认 serverUrl 后重试。'
          : '\n未探测到 DSH 桌面（标准安装位置），请填写 desktopExePath / desktopRuntimeJson 后重试。'),
    );
    process.exit(1);
  }
  const cfg = readJson<ShellConfig>(CONFIG_PATH);
  if (!cfg?.serverUrl || !cfg.desktopExePath || !cfg.desktopRuntimeJson) {
    console.error(
      `配置不完整（${CONFIG_PATH}）：serverUrl / desktopExePath / desktopRuntimeJson 均必填。`,
    );
    process.exit(1);
  }
  return cfg;
}

export function loadSession(): Session | null {
  return readJson<Session>(SESSION_PATH);
}

export function saveSession(session: Session): void {
  mkdirSync(SHELL_DIR, { recursive: true });
  writeFileSync(SESSION_PATH, `${JSON.stringify(session, null, 2)}\n`, 'utf8');
}

/** 清除登录态（session 文件保留、内容清空） */
export function clearSession(): void {
  if (existsSync(SESSION_PATH)) writeFileSync(SESSION_PATH, '', 'utf8');
}

/** 读取验签公钥信任集：本地存储与内置初始信任锚合并去重（锚恒在） */
export function loadTrustedKeys(): TrustedKeys {
  const stored = readJson<TrustedKeys>(KEYS_PATH);
  const keys = new Set<string>(stored?.keys ?? []);
  keys.add(ANCHOR_PUBLIC_KEY.trim());
  return { keys: [...keys] };
}

/**
 * 合并在线下发的验签公钥（去重；已有信任集永不缩小）
 * @param pem 公钥 PEM 文本
 */
export function mergeTrustedKey(pem: string): void {
  const current = loadTrustedKeys();
  const keys = new Set(current.keys.map((k) => k.trim()));
  keys.add(pem.trim());
  mkdirSync(SHELL_DIR, { recursive: true });
  writeFileSync(KEYS_PATH, `${JSON.stringify({ keys: [...keys] }, null, 2)}\n`, 'utf8');
}
