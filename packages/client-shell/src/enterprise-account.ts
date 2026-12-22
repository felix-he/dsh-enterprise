/**
 * @file 企业账号身份快照（桌面可读）
 * @desc 拉起桌面前用控制面 /api/auth/me 刷新 $DSH_HOME/enterprise-account.json（仅
 *   username / displayName，无令牌）。401 删文件避免错显上一用户；其它失败保留旧文件且不抛出。
 * @author felix-he
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ApiError, fetchMe } from './api.js';
import { HOME_DIR, loadConfig, loadSession } from './config.js';
import type { ShellConfig } from './config.js';

export const ENTERPRISE_ACCOUNT_FILENAME = 'enterprise-account.json';

/** 企业 home 根下的身份快照路径 */
export function enterpriseAccountPath(homeDir: string = HOME_DIR): string {
  return join(homeDir, ENTERPRISE_ACCOUNT_FILENAME);
}

/**
 * 写入身份快照（仅用户名与显示名）
 * @param homeDir 企业 DSH_HOME
 * @param identity 控制面 /api/auth/me 摘录
 */
export function writeEnterpriseAccountFile(
  homeDir: string,
  identity: { username: string; displayName: string | null },
): void {
  mkdirSync(homeDir, { recursive: true });
  writeFileSync(
    enterpriseAccountPath(homeDir),
    `${JSON.stringify({
      username: identity.username,
      displayName: identity.displayName,
    })}\n`,
    'utf8',
  );
}

/** 删除身份快照（会话失效 / 换账号） */
export function removeEnterpriseAccountFile(homeDir: string = HOME_DIR): void {
  const path = enterpriseAccountPath(homeDir);
  if (existsSync(path)) rmSync(path);
}

/**
 * 用当前企业会话刷新桌面可读身份文件；未登录静默跳过
 * @param cfg 壳配置；缺省 loadConfig()
 * @param homeDir 目标 home；缺省 HOME_DIR
 */
export async function refreshEnterpriseAccountIdentity(
  cfg: ShellConfig = loadConfig(),
  homeDir: string = HOME_DIR,
): Promise<void> {
  const session = loadSession();
  if (!session) return;
  try {
    const me = await fetchMe(cfg, session);
    writeEnterpriseAccountFile(homeDir, {
      username: me.username,
      displayName: me.displayName,
    });
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      removeEnterpriseAccountFile(homeDir);
      console.warn('企业账号身份刷新失败：登录已过期，已清除桌面身份快照。');
      return;
    }
    console.warn(
      `企业账号身份刷新失败：${err instanceof Error ? err.message : String(err)}（保留既有快照，不阻断启动）`,
    );
  }
}
