import { describe, expect, it } from 'vitest';
import { planDeleteArtifact } from '../../src/artifacts/delete-decision.js';

describe('planDeleteArtifact（装配包手动清理决策）', () => {
  it('不存在 → not-found（404）', () => {
    expect(planDeleteArtifact({ exists: false, status: 'registered' })).toEqual({
      kind: 'not-found',
    });
  });

  it('已登记 → must-withdraw（409）', () => {
    expect(planDeleteArtifact({ exists: true, status: 'registered' })).toEqual({
      kind: 'must-withdraw',
    });
  });

  it('已撤回 → delete', () => {
    expect(planDeleteArtifact({ exists: true, status: 'withdrawn' })).toEqual({ kind: 'delete' });
  });
});
