/**
 * @file 扩展条目删除决策测试
 * @desc 验证永久删除的状态门槛。
 * @author felix-he
 */
import { describe, expect, it } from 'vitest';

import { planDeleteExtension } from '../../src/extensions/delete-decision.js';

describe('planDeleteExtension', () => {
  it('不存在的条目返回 not-found', () => {
    expect(planDeleteExtension({ exists: false, statuses: [] })).toEqual({ kind: 'not-found' });
  });

  it('存在已上架版本时要求先下架', () => {
    expect(planDeleteExtension({ exists: true, statuses: ['unpublished', 'published'] })).toEqual({
      kind: 'must-unpublish',
    });
  });

  it('所有版本均为草稿或已下架时允许删除', () => {
    expect(planDeleteExtension({ exists: true, statuses: ['draft', 'unpublished'] })).toEqual({
      kind: 'delete',
    });
  });
});
