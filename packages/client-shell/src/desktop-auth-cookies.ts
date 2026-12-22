/**
 * @file 拉起桌面前清理本机回环 dsh-auth cookie
 * @desc 官方桌面每次启动向 127.0.0.1 写入一张以 dsh-auth- 为前缀的会话 cookie，
 *   名称含当次端口，域名不含端口。Chromium 会把该主机上的历史 cookie 全部带上，
 *   积到 Node 16KB 请求头上限后 Host 返回 431，壳只报
 *   desktop welcome: Web authentication failed / Web request failed。
 *   这些 cookie 随进程退出即失效，拉起前全部删除；失败不阻断启动。
 * @author felix-he
 */
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

/** 官方壳 session cookie 前缀（无 LIKE 通配符，可直接拼接 %） */
export const DESKTOP_AUTH_COOKIE_PREFIX = 'dsh-auth-';

/** Host 只绑这些回环主机；其它域名的 cookie 不属于这张会话 */
const DESKTOP_AUTH_COOKIE_HOSTS = ['127.0.0.1', 'localhost', '[::1]'] as const;

/** 桌面正在运行时库文件会被锁住，短等后放弃，避免拖住启动 */
const COOKIE_DB_BUSY_TIMEOUT_MS = 250;

interface CookieStatement {
  run(...params: string[]): { changes: number | bigint };
}

interface CookieDatabase {
  prepare(sql: string): CookieStatement;
  close(): void;
}

interface SqliteModule {
  DatabaseSync: new (path: string, options?: { timeout?: number }) => CookieDatabase;
}

/**
 * 官方桌面 Electron userData 下的 Chromium cookie 库。
 * 包名 @deepseek-ai/dsh-desktop 在 Windows 上落在 %APPDATA%\@deepseek-ai\dsh-desktop。
 * @param env 环境变量；缺省取 process.env。无 APPDATA 时返回 undefined（非 Windows 壳不清理）
 * @returns Network/Cookies 路径；无法定位时返回 undefined
 */
export function desktopAuthCookieDatabasePath(
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const appData = env.APPDATA;
  if (typeof appData !== 'string' || appData.length === 0) return undefined;
  return join(appData, '@deepseek-ai', 'dsh-desktop', 'Network', 'Cookies');
}

/**
 * 删掉回环主机上全部 dsh-auth- cookie。库不存在由调用方跳过；打不开或没有 cookies 表时抛错。
 * @param databasePath Chromium Cookies 库路径
 * @returns 删除行数
 */
export function clearStaleDesktopAuthCookies(databasePath: string): number {
  const db = openCookieDatabase(databasePath);
  try {
    const result = db
      .prepare(
        `DELETE FROM cookies
         WHERE host_key IN (?, ?, ?)
           AND name LIKE ?`,
      )
      .run(...DESKTOP_AUTH_COOKIE_HOSTS, `${DESKTOP_AUTH_COOKIE_PREFIX}%`);
    return Number(result.changes);
  } finally {
    db.close();
  }
}

/**
 * 按当前环境定位并清理。库文件还不存在（桌面从未启动）时返回 0。
 * @param env 环境变量；缺省取 process.env
 * @returns 删除行数
 */
export function sweepStaleDesktopAuthCookies(env: NodeJS.ProcessEnv = process.env): number {
  const databasePath = desktopAuthCookieDatabasePath(env);
  if (databasePath === undefined || !existsSync(databasePath)) return 0;
  return clearStaleDesktopAuthCookies(databasePath);
}

type WarningListener = (...args: unknown[]) => void;

// 过滤窗可能跨过 nextTick，同一轮事件循环里的第二次打开不能把过滤监听器当成原来的监听器保存下来。
let savedWarningListeners: WarningListener[] | null = null;
let cookieDatabaseDepth = 0;
let warningRestoreScheduled = false;
const forwardedWarnings: unknown[] = [];

function onFilteredWarning(warning: unknown): void {
  const err = warning as Error;
  if (err?.name === 'ExperimentalWarning' && String(err.message).includes('SQLite')) return;
  forwardedWarnings.push(warning);
}

function restoreWarningListeners(): void {
  process.removeAllListeners('warning');
  for (const listener of savedWarningListeners ?? []) process.on('warning', listener);
  savedWarningListeners = null;
  const pending = forwardedWarnings.splice(0);
  for (const warning of pending) process.emit('warning', warning);
}

/**
 * node:sqlite 首次使用会在 nextTick 抛 ExperimentalWarning，有监听器时 Node 不再写 stderr。
 * 还原也放在 nextTick，且排在这次实验提示之后，所以提示被吞掉，其它 warning 原样发出。
 */
function loadSqlite(): SqliteModule {
  // 启动器 SEA 由 esbuild 打成 CJS，import.meta.url 是空对象。模块顶层对它 createRequire
  // 会在 GUI 进程加载时抛错，窗口还没创建进程就退出。node:sqlite 是内建模块，
  // 用当前可执行文件的绝对路径解析；dev 与封装后同一条路径，且只在真正打开库时加载。
  return createRequire(process.execPath)('node:sqlite') as SqliteModule;
}

function openCookieDatabase(databasePath: string): CookieDatabase {
  if (savedWarningListeners === null) {
    savedWarningListeners = process.listeners('warning').slice() as WarningListener[];
    process.removeAllListeners('warning');
    process.on('warning', onFilteredWarning);
  }
  cookieDatabaseDepth++;
  try {
    const { DatabaseSync } = loadSqlite();
    return new DatabaseSync(databasePath, { timeout: COOKIE_DB_BUSY_TIMEOUT_MS });
  } finally {
    cookieDatabaseDepth--;
    if (cookieDatabaseDepth === 0 && !warningRestoreScheduled) {
      warningRestoreScheduled = true;
      process.nextTick(() => {
        warningRestoreScheduled = false;
        if (cookieDatabaseDepth !== 0) return;
        restoreWarningListeners();
      });
    }
  }
}
