/**
 * @file 专家详情切换项
 * @desc 人格、能力、版本三项切换及其 Lucide 图标。
 * @author TraeCode
 */
import { Blocks, History, UserRound, type LucideIcon } from 'lucide-react';

export type PresetDetailSection = 'persona' | 'capability' | 'versions';

export const PRESET_DETAIL_NAV: {
  value: PresetDetailSection;
  label: string;
  icon: LucideIcon;
}[] = [
  { value: 'persona', label: '人格', icon: UserRound },
  { value: 'capability', label: '能力', icon: Blocks },
  { value: 'versions', label: '版本', icon: History },
];
