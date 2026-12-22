/**
 * @file 装配包手动清理决策
 * @desc 纯函数：仅已撤回版本可硬删；已登记须先撤回（409）。行不存在 404。
 * @author felix-he
 */

/** 装配包删除决策结果 */
export type ArtifactDeletePlan =
  { kind: 'not-found' } | { kind: 'must-withdraw' } | { kind: 'delete' };

/**
 * 装配包硬删决策
 * @param input 存在性与当前 status
 * @returns 删除计划（not-found / must-withdraw / delete）
 */
export function planDeleteArtifact(input: {
  exists: boolean;
  status: 'registered' | 'withdrawn';
}): ArtifactDeletePlan {
  if (!input.exists) return { kind: 'not-found' };
  if (input.status === 'registered') return { kind: 'must-withdraw' };
  return { kind: 'delete' };
}
