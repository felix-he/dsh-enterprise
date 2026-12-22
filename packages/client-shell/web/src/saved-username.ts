/**
 * @file 启动器登录用户名本地记忆
 * @desc 仅存最近登录成功的用户名（不含密码）；WebView2 localStorage，键名固定。
 *   跨启动保留依赖宿主固定 UserDataFolder（见 LauncherHost.cs）。读写失败时静默降级。
 * @author felix-he
 */

export const LAUNCHER_LAST_USERNAME_KEY = 'dsh-launcher-last-username';

/** 读取缓存用户名；无缓存或不可用返回空串 */
export function getSavedLauncherUsername(): string {
  try {
    const raw = localStorage.getItem(LAUNCHER_LAST_USERNAME_KEY);
    if (raw === null) return '';
    const trimmed = raw.trim();
    return trimmed;
  } catch {
    return '';
  }
}

/** 登录成功后写入；空串不写、不清理既有缓存 */
export function setSavedLauncherUsername(username: string): void {
  const trimmed = username.trim();
  if (!trimmed) return;
  try {
    localStorage.setItem(LAUNCHER_LAST_USERNAME_KEY, trimmed);
  } catch {
    // localStorage 不可用（隐私模式等）
  }
}
