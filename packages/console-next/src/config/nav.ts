/**
 * @file 侧栏导航结构与角标
 * @desc 唯一导航结构来源（研发标准 §2.2 / 设计说明 §2 导航模型）：五组一级按治理时序排列
 *   （判断 → 发布 → 内容 → 访问 → 审计），标题用词固定为 §12.1 术语表译法，不得同义替换；
 *   path 与 routes.tsx 唯一路由表一一对应。每项 icon 对应原型 v3/*.html 的 SVG symbol
 *   （i-layout/i-monitor/i-package/i-bot/i-blocks/i-database/i-users/i-activity/i-shield，
 *   均为 lucide 图标路径），照原型逐项配对，不得替换为"等价物"。角标 NavBadges 由治理快照推导
 *   （阻断 / 待发布 / 待装载），见 lib/governance.ts 的 deriveShellStatus。
 * @author TraeCode
 */
import {
  Activity,
  Blocks,
  Bot,
  Cloud,
  Database,
  FilePenLine,
  LayoutDashboard,
  Monitor,
  Network,
  Package,
  Sparkles,
  ShieldCheck,
  Users,
  type LucideIcon,
} from 'lucide-react';

/** 导航项 */
export interface NavItem {
  /** 路由 path（与 routes.tsx 一致） */
  path: string;
  /** 侧栏标题（§12.1 术语表用词） */
  label: string;
  /** 侧栏图标（原型 SVG symbol 的 lucide 对应项，16px） */
  icon: LucideIcon;
  /** 仅管理员可见（预设提供商目录） */
  adminOnly?: boolean;
}

/** 导航组：label 为侧栏分组标题 */
export interface NavGroup {
  label: string;
  items: NavItem[];
}

/** 五组一级导航（判断 → 发布 → 内容 → 访问 → 审计） */
export const NAV_GROUPS: NavGroup[] = [
  {
    label: '判断',
    items: [{ path: '/overview', label: '总览', icon: LayoutDashboard }],
  },
  {
    label: '发布',
    items: [
      { path: '/desktop', label: '桌面安装包', icon: Monitor },
      { path: '/cloud-homes', label: '云端服务', icon: Cloud },
      { path: '/artifacts', label: '装配包', icon: Package },
    ],
  },
  {
    label: '内容',
    items: [
      { path: '/presets', label: '专家', icon: Bot },
      { path: '/extensions', label: '插件与技能', icon: Blocks },
      { path: '/kb', label: '知识库', icon: Database },
      { path: '/kb-maintain', label: '知识库维护', icon: FilePenLine },
      {
        path: '/provider-catalog',
        label: '提供商目录',
        icon: Network,
        adminOnly: true,
      },
      {
        path: '/model',
        label: '模型',
        icon: Sparkles,
        adminOnly: true,
      },
    ],
  },
  {
    label: '访问',
    items: [{ path: '/accounts', label: '账号与权限', icon: Users }],
  },
  {
    label: '审计',
    items: [
      { path: '/telemetry', label: '遥测事件', icon: Activity },
      { path: '/kb-audit', label: '知识库访问', icon: ShieldCheck },
    ],
  },
];

/** 单项角标：count 为 null 表示该来源数据未就绪（显示「—」）；label 同时作 aria-label 与 title */
export interface NavBadge {
  count: number | null;
  /** 阻断类 danger、待处理类 warn */
  tone: 'danger' | 'warn';
  label: string;
}

/** 侧栏角标来源约定：键为路由 path；未出现的路由没有角标来源，不渲染任何内容 */
export type NavBadges = Partial<Record<string, NavBadge>>;

export type ResolvedBadge = { kind: 'none' } | { kind: 'pending' } | ({ kind: 'count' } & NavBadge);

/**
 * 角标推导（§5.1 不显示 0）：无来源或计数为 0 → none；来源未就绪 → pending（「—」）；正值 → count
 * @param badges 各路由角标
 * @param path 路由 path
 */
export function resolveBadge(badges: NavBadges, path: string): ResolvedBadge {
  const badge = badges[path];
  if (!badge) return { kind: 'none' };
  if (badge.count === null) return { kind: 'pending' };
  return badge.count > 0 ? { kind: 'count', ...badge } : { kind: 'none' };
}
