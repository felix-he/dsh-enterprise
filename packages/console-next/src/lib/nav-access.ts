/**
 * @file 导航可见性
 * @desc 仅「预设提供商目录」按管理员角色隐藏入口；服务端仍为最终约束。
 * @author felix-he
 */
import { useMemo } from 'react';

import { NAV_GROUPS, type NavGroup, type NavItem } from '@/config/nav';
import { useAuth } from '@/hooks/useAuth';

/**
 * 由当前 pathname 命中导航项：精确相等或以其 path + '/' 为前缀；多命中取 path 更长的一项。
 */
export function matchNavItem(pathname: string, groups: NavGroup[]): NavItem | null {
  let best: NavItem | null = null;
  for (const group of groups) {
    for (const item of group.items) {
      const exact = pathname === item.path;
      const nested = pathname.startsWith(`${item.path}/`);
      if (!exact && !nested) continue;
      if (!best || item.path.length > best.path.length) best = item;
    }
  }
  return best;
}

/**
 * 非管理员剔除 adminOnly 项
 * @param groups 全量导航
 * @param role 当前角色；未登录视为非管理员
 */
export function filterNavGroups(groups: NavGroup[], role: 'admin' | 'user' | null): NavGroup[] {
  if (role === 'admin') return groups;
  return groups
    .map((group) => ({
      ...group,
      items: group.items.filter((item: NavItem) => !item.adminOnly),
    }))
    .filter((group) => group.items.length > 0);
}

/** 侧栏与命令面板共用的已过滤导航 */
export function useNavGroups(): NavGroup[] {
  const { role } = useAuth();
  return useMemo(() => filterNavGroups(NAV_GROUPS, role), [role]);
}
