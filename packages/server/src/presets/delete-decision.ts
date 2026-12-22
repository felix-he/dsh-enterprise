/**
 * @file 专家删除决策
 * @desc 草稿与已禁用专家允许永久删除，仍发布中的专家必须先禁用。
 * @author felix-he
 */
export type PresetDeletePlan =
  | { kind: 'not-found' }
  | { kind: 'must-be-draft' }
  | { kind: 'must-preserve-history' }
  | { kind: 'delete' };

/**
 * 判断专家条目是否允许永久删除
 * @param input 条目状态与版本状态
 * @returns 删除计划
 */
export function planDeletePreset(input: {
  exists: boolean;
  status: 'draft' | 'published' | 'disabled';
  versionStatuses: readonly ('draft' | 'published')[];
}): PresetDeletePlan {
  if (!input.exists) return { kind: 'not-found' };
  if (input.status === 'published') return { kind: 'must-be-draft' };
  if (input.status === 'draft' && input.versionStatuses.includes('published')) {
    return { kind: 'must-preserve-history' };
  }
  return { kind: 'delete' };
}
