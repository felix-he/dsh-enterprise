/**
 * @file 控制台应用总装
 * @desc 只做 Provider 与会话分支组合，不含页面逻辑（§2.2）：checking 渲染全屏骨架占位（§5.5 无
 *   spinner 覆盖）、anonymous 直接渲染登录页（§2.4 不设 /login 路由）、authed 经 AppShell 包裹
 *   唯一路由表（main#main 由 AppShell 提供，此处不再建，避免重复 landmark）。各页 lazy 加载，
 *   Suspense 兜底放在 AppShell 内，用 §5.5 的 5 行骨架、不显示文字。401 由 App 层唯一消费
 *   （§1.5）：api 抛 UnauthorizedError 前同步回调本层注册的处理器清会话切登录，页面自身不判。
 *   Toaster 挂顶层（§6.1：右下 2.4s，theme 跟随 useTheme）；TooltipProvider 包裹全树，
 *   Radix Tooltip 必须在 Provider 内使用。
 * @author TraeCode
 */
import { Suspense, useEffect } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';

import { onUnauthorized } from '@/api';
import { AppShell } from '@/components/layout/AppShell';
import { Skeleton } from '@/components/ui/skeleton';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { logout, useAuth } from '@/hooks/useAuth';
import { useTheme } from '@/hooks/useTheme';
import { Login } from '@/pages/Login';
import { ROUTES } from '@/routes';

/** 路由分片未到时的页面骨架（§5.5：卡片内 5 行，无文字） */
function PageFallback() {
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border p-4" aria-busy="true">
      <Skeleton className="h-10" />
      <Skeleton className="h-10" />
      <Skeleton className="h-10" />
      <Skeleton className="h-10" />
      <Skeleton className="h-10" />
    </div>
  );
}

/** 会话确立中的全屏骨架占位（§5.5：骨架而非 spinner 覆盖） */
function CheckingScreen() {
  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <div className="flex w-[560px] flex-col gap-3">
        <Skeleton className="h-10" />
        <Skeleton className="h-10" />
        <Skeleton className="h-10" />
      </div>
    </div>
  );
}

export function App() {
  const { status } = useAuth();
  const { theme } = useTheme();

  // §1.5 唯一消费点：任意请求 401 同步回调清会话切登录占位；卸载时注销
  useEffect(() => onUnauthorized(() => logout()), []);

  return (
    <TooltipProvider>
      <HashRouter>
        {status === 'authed' ? (
          <AppShell>
            <Suspense fallback={<PageFallback />}>
              <Routes>
                <Route path="/" element={<Navigate to="/overview" replace />} />
                {ROUTES.map((route) => (
                  <Route key={route.path} path={route.path} element={route.element} />
                ))}
                <Route path="*" element={<Navigate to="/overview" replace />} />
              </Routes>
            </Suspense>
          </AppShell>
        ) : status === 'anonymous' ? (
          <Login />
        ) : (
          <CheckingScreen />
        )}
      </HashRouter>
      <Toaster theme={theme} duration={2400} position="bottom-right" />
    </TooltipProvider>
  );
}
