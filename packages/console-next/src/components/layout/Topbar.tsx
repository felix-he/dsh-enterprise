/**
 * @file 顶栏
 * @desc 面包屑（原型 .crumbs：治理 / 当前页，当前页名由 NAV_GROUPS 反查）+ 搜索触发器
 *   （原型 .search-trigger，文案与 kbd 按平台显示 ⌘K / Ctrl K，点击或快捷键打开命令面板）+
 *   服务状态区（原型 .status ×2：官方源可达 / 不可达、N 项阻断 / 无阻断，
 *   数据由外壳从治理快照推导后传入；未就绪为中性点加「—」，禁止假状态）+ 主题切换 + 账号菜单。账号区仅在已登录（useAuth().user 非空，
 *   即 status=authed）时渲染，登录占位由上层处理；面板中的 role 仅做术语文案映射（§12.1），
 *   不构成能力分支（§9.1）。
 * @author TraeCode
 */
import { useState } from 'react';
import { Moon, Search, Sun } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';

import { CommandPalette } from '@/components/layout/CommandPalette';

import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { StatusDot } from '@/components/common/StatusDot';
import { NAV_GROUPS } from '@/config/nav';
import { matchNavItem } from '@/lib/nav-access';
import { logout, useAuth } from '@/hooks/useAuth';
import { useTheme } from '@/hooks/useTheme';

/** Mac 平台显示 ⌘K，其余显示 Ctrl K（原型文案口径） */
const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);

/** 账号菜单里的角色文本。只映射文案，不参与导航或动作显隐（§9.1） */
const ROLE_LABEL: Record<'admin' | 'user', string> = {
  admin: '管理员',
  user: '普通账号',
};

/** 由路由反查导航项标题，作为面包屑第二级 */
function useCurrentPageLabel(): string | null {
  const { pathname } = useLocation();
  return matchNavItem(pathname, NAV_GROUPS)?.label ?? null;
}

export interface TopbarProps {
  /** 官方源可达；null = 未就绪 */
  officialReachable: boolean | null;
  /** 发布阻断数；null = 未就绪 */
  blockers: number | null;
}

function OfficialStatus({ reachable }: { reachable: boolean | null }) {
  if (reachable === null) return <StatusDot tone="neutral">官方源 —</StatusDot>;
  return reachable ? (
    <StatusDot tone="ok">官方源可达</StatusDot>
  ) : (
    <StatusDot tone="danger">官方源不可达</StatusDot>
  );
}

function BlockerStatus({ count }: { count: number | null }) {
  if (count === null) return <StatusDot tone="neutral">阻断 —</StatusDot>;
  return count > 0 ? (
    <StatusDot tone="warn">{`${count} 项阻断`}</StatusDot>
  ) : (
    <StatusDot tone="ok">无阻断</StatusDot>
  );
}

export function Topbar({ officialReachable, blockers }: TopbarProps) {
  const { theme, toggle } = useTheme();
  const { user } = useAuth();
  const currentPage = useCurrentPageLabel();
  const [commandOpen, setCommandOpen] = useState(false);

  return (
    <header className="sticky top-0 z-20 flex h-14 items-center gap-4 border-b border-border bg-background px-6 max-[900px]:px-4">
      {/* 面包屑（原型 .crumbs）：治理 / 当前页；900px 以下收起避免挤压搜索框 */}
      <div className="flex items-center gap-1.5 text-sm whitespace-nowrap max-[900px]:hidden">
        <span className="text-muted-foreground">治理</span>
        <span className="text-muted-foreground">/</span>
        <b className="font-medium text-foreground">{currentPage ?? '治理'}</b>
      </div>

      <button
        type="button"
        aria-label="搜索页面或对象"
        aria-haspopup="dialog"
        aria-expanded={commandOpen}
        onClick={() => setCommandOpen(true)}
        className="flex h-9 w-[260px] items-center gap-2 rounded-md border border-input bg-background px-2.5 text-sm text-muted-foreground outline-none hover:bg-accent focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 max-[900px]:w-auto max-[900px]:flex-1"
      >
        <Search className="size-4" aria-hidden="true" />
        <span className="max-[900px]:hidden">搜索页面或对象</span>
        <kbd className="ml-auto rounded-sm border border-border bg-muted/60 px-1 font-sans text-xs text-muted-foreground">
          {IS_MAC ? '⌘K' : 'Ctrl K'}
        </kbd>
      </button>

      <div className="ml-auto flex items-center gap-4">
        {/* 服务状态区（原型 .status ×2 + .vr） */}
        <div className="flex items-center gap-4 max-[1200px]:hidden">
          <OfficialStatus reachable={officialReachable} />
          <BlockerStatus count={blockers} />
        </div>
        <span className="h-5 w-px bg-border max-[1200px]:hidden" aria-hidden="true" />
        <Button
          variant="ghost"
          size="icon"
          onClick={toggle}
          aria-label={theme === 'dark' ? '切换到浅色主题' : '切换到深色主题'}
        >
          {theme === 'dark' ? <Sun className="size-4" /> : <Moon className="size-4" />}
        </Button>

        {user ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label="账号菜单"
              className="rounded-full border border-transparent outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <Avatar className="size-7">
                <AvatarFallback className="bg-secondary text-xs font-semibold text-secondary-foreground">
                  {user.username.charAt(0)}
                </AvatarFallback>
              </Avatar>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>
                <div className="text-sm font-medium">{user.displayName || user.username}</div>
                <div className="mt-0.5 text-xs font-normal text-muted-foreground">
                  {ROLE_LABEL[user.role]}
                </div>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <Link to="/accounts">账号与权限</Link>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => logout()}>退出登录</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
      <CommandPalette open={commandOpen} onOpenChange={setCommandOpen} />
    </header>
  );
}
