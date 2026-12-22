/**
 * @file 扩展条目删除决策
 * @desc 条目包含任一已上架版本时必须先下架；不存在的条目返回 not-found。
 * @author felix-he
 */
export type ExtensionDeletePlan =
  { kind: 'not-found' } | { kind: 'must-unpublish' } | { kind: 'delete' };

/**
 * 判断扩展条目是否允许永久删除
 * @param input 条目存在性与各版本当前状态
 * @returns 删除计划
 */
export function planDeleteExtension(input: {
  exists: boolean;
  statuses: readonly ('draft' | 'published' | 'unpublished')[];
}): ExtensionDeletePlan {
  if (!input.exists) return { kind: 'not-found' };
  if (input.statuses.includes('published')) return { kind: 'must-unpublish' };
  return { kind: 'delete' };
}
