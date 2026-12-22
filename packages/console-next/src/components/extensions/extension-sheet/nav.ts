/**
 * @file 扩展详情切换项
 * @desc 插件能力/审核/版本与技能正文/版本的 Lucide 导航项。
 * @author TraeCode
 */
import { Blocks, FileText, History, ShieldAlert, type LucideIcon } from 'lucide-react';

export type ExtensionDetailSection = 'review' | 'capability' | 'versions' | 'body';

export type ExtensionNavItem = {
  value: ExtensionDetailSection;
  label: string;
  icon: LucideIcon;
};

export const EXTENSION_PLUGIN_NAV: ExtensionNavItem[] = [
  { value: 'capability', label: '能力', icon: Blocks },
  { value: 'review', label: '审核', icon: ShieldAlert },
  { value: 'versions', label: '版本', icon: History },
];

export const EXTENSION_SKILL_NAV: ExtensionNavItem[] = [
  { value: 'body', label: '正文', icon: FileText },
  { value: 'versions', label: '版本', icon: History },
];
