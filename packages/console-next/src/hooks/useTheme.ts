/**
 * @file 主题切换 Hook
 * @desc 深色模式经 <html> 根元素挂/摘 .dark 类生效；浅色默认，选择持久化到 localStorage。
 *       主题是全局状态：模块级 store + 订阅广播，App（Toaster）与 Topbar（切换按钮）等
 *       多消费方共享同一份真源，任一处切换其余立即同步；模块加载即应用持久化主题，先于
 *       React 挂载，避免主题闪烁
 * @author TraeCode
 */
import { useCallback, useSyncExternalStore } from 'react';

/** 主题持久化键 */
const THEME_KEY = 'dsh-ent-console-theme';

export type Theme = 'light' | 'dark';

function readStoredTheme(): Theme {
  try {
    return localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light';
  } catch {
    // localStorage 不可用（隐私模式等）时退回浅色默认
    return 'light';
  }
}

let currentTheme: Theme = readStoredTheme();
const listeners = new Set<() => void>();

function applyTheme(theme: Theme) {
  document.documentElement.classList.toggle('dark', theme === 'dark');
}

function broadcast() {
  for (const listener of listeners) listener();
}

// 模块加载即同步 .dark 类，不等待首个消费方挂载
applyTheme(currentTheme);

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 读取共享主题并支持切换；theme 与 <html> 的 .dark 类、localStorage 三方保持一致 */
export function useTheme() {
  const theme = useSyncExternalStore(subscribe, () => currentTheme);

  const toggle = useCallback(() => {
    currentTheme = currentTheme === 'light' ? 'dark' : 'light';
    applyTheme(currentTheme);
    try {
      localStorage.setItem(THEME_KEY, currentTheme);
    } catch {
      // 持久化失败不影响本次会话内的主题切换
    }
    broadcast();
  }, []);

  return { theme, toggle };
}
