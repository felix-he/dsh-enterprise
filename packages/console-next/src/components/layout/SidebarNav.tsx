/**
 * @file 侧栏导航
 * @desc 渲染 config/nav.ts 的五组导航（研发标准 §5.1）：每项 icon + 标题 + 角标。icon 16px，
 *   默认 muted、当前项转前景色（原型 .nav-item .icon / .is-active .icon）；当前项按
 *   useLocation().pathname 精确匹配，标记 aria-current="page" 并以 bg-secondary 呈现。
 *   角标（原型 .nav-count--danger / --warn）：有来源未就绪显示「—」，计数 0 与无来源不渲染（§5.1 不显示 0）；
 *   着色按语义——阻断类 text-danger、待处理类 text-warn，aria-label 为完整语义文案。
 *   900px 以下按原型断点转横排换行（app.css:1687）。
 * @author TraeCode
 */
import { Link, useLocation } from 'react-router-dom';

import { resolveBadge, type NavBadges } from '@/config/nav';
import { matchNavItem, useNavGroups } from '@/lib/nav-access';
import { cn } from '@/lib/utils';

export interface SidebarNavProps {
  /** 各路由角标；未传的路由不渲染角标 */
  badges?: NavBadges;
}

export function SidebarNav({ badges }: SidebarNavProps) {
  const { pathname } = useLocation();
  const navGroups = useNavGroups();
  const activeNav = matchNavItem(pathname, navGroups);

  return (
    <nav
      aria-label="主导航"
      className="min-h-0 flex-1 overflow-y-auto pt-2.5 pb-1 max-[900px]:flex max-[900px]:flex-wrap max-[900px]:gap-1 max-[900px]:overflow-visible"
    >
      {navGroups.map((group, index) => (
        <div
          key={group.label}
          className={cn(index === 0 ? 'mt-0' : 'mt-[18px]', 'max-[900px]:mt-2')}
        >
          <div className="px-2 pb-1.5 text-xs font-medium text-muted-foreground">{group.label}</div>
          <ul>
            {group.items.map((item) => {
              const badge = resolveBadge(badges ?? {}, item.path);
              const active = activeNav?.path === item.path;
              return (
                <li key={item.path}>
                  <Link
                    to={item.path}
                    aria-current={active ? 'page' : undefined}
                    className={cn(
                      'flex h-8 items-center gap-2 rounded-md border border-transparent px-2 text-sm font-medium outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50',
                      active ? 'bg-secondary' : 'hover:bg-accent',
                    )}
                  >
                    <item.icon
                      aria-hidden="true"
                      className={cn(
                        'size-4 shrink-0',
                        active ? 'text-foreground' : 'text-muted-foreground',
                      )}
                    />
                    {item.label}
                    {badge.kind === 'pending' ? (
                      <span className="ml-auto text-xs text-muted-foreground" title="数据未就绪">
                        —
                      </span>
                    ) : badge.kind === 'count' ? (
                      <span
                        className={cn(
                          'ml-auto text-xs font-medium tabular-nums',
                          badge.tone === 'danger' ? 'text-danger' : 'text-warn',
                        )}
                        title={badge.label}
                        aria-label={badge.label}
                      >
                        {badge.count}
                      </span>
                    ) : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}
