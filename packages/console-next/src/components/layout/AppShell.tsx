/**
 * @file 应用外壳
 * @desc 研发标准 §5.1：256px 侧栏 + 主区（顶栏 + 内容）双列栅格；900px 以下按原型断点
 *   （assets/app.css @media max-width:900px）改单列、侧栏转顶部横排导航，只保证不破版。
 *   侧栏结构：品牌块（原型 .brand，mark 字号按 §13.12 裁决用 text-xs）→ 导航；原型侧栏的环境块
 *   （.env）经裁决不实现（单环境部署无信息量），侧栏底部用户区移至顶栏（见 Topbar），
 *   原型侧栏无 footer。首个可聚焦元素是「跳到主内容」链接（§11.1 / §13.7）：视觉隐藏、
 *   聚焦时视口左上角展开；HashRouter 下不能依赖 href 锚点原生跳转（会改写路由 hash），
 *   故拦截默认行为后手动聚焦 #main。侧栏角标与顶栏状态区由治理快照推导（lib/shell-status.ts），
 *   外壳挂载即订阅快照，退出登录卸载时快照随之清空。
 *   根栅格 h-dvh 限定视口高度：右侧主区 flex-1 后子页可用 h-full 填满余高并在内部滚动。
 * @author TraeCode
 */
import type { ReactNode } from 'react';

import { SidebarNav } from '@/components/layout/SidebarNav';
import { Topbar } from '@/components/layout/Topbar';
import { useGovernanceSnapshot } from '@/hooks/useGovernanceSnapshot';
import { deriveShellStatus } from '@/lib/shell-status';

export interface AppShellProps {
  children: ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  const { snapshot } = useGovernanceSnapshot();
  const status = deriveShellStatus(snapshot);
  return (
    <div className="grid h-dvh max-h-dvh overflow-hidden grid-cols-[256px_minmax(0,1fr)] max-[900px]:grid-cols-[1fr]">
      <a
        href="#main"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById('main')?.focus();
        }}
        className="fixed left-2 top-2 z-50 flex h-0 w-0 items-center overflow-hidden rounded-md border border-border bg-card px-0 text-sm font-medium text-foreground outline-none focus:h-9 focus:w-auto focus:overflow-visible focus:px-3 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        跳到主内容
      </a>

      <aside className="sticky top-0 flex h-screen flex-col border-r border-border bg-background p-3 max-[900px]:static max-[900px]:h-auto max-[900px]:border-r-0 max-[900px]:border-b">
        {/* 品牌块无底边。与首个分组标签间距 24px：本块 pb-3.5（14px）+ 导航 pt-2.5（10px）。 */}
        <div className="flex items-center gap-2.5 px-2 pt-1.5 pb-3.5">
          <div
            aria-hidden="true"
            className="grid size-8 shrink-0 place-items-center rounded-md bg-foreground text-xs font-bold tracking-[0.04em] text-background"
          >
            AI
          </div>
          <div className="min-w-0">
            <span className="block text-sm leading-[18px] font-semibold">智能体治理平台</span>
            <span className="block text-xs leading-4 text-muted-foreground">
              Agent Governance Platform
            </span>
          </div>
        </div>
        <SidebarNav badges={status.badges} />
      </aside>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <Topbar officialReachable={status.officialReachable} blockers={status.blockers} />
        <main
          id="main"
          tabIndex={-1}
          className="mx-auto flex min-h-0 w-full max-w-[1440px] flex-1 flex-col gap-4 overflow-y-auto px-6 pb-12 pt-6 max-[900px]:p-4"
        >
          {children}
        </main>
      </div>
    </div>
  );
}
