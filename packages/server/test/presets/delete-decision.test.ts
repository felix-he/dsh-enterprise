/**
 * @file 专家删除决策测试
 * @desc 验证草稿专家删除的状态门槛。
 * @author felix-he
 */
import { describe, expect, it } from 'vitest';

import { planDeletePreset } from '../../src/presets/delete-decision.js';

describe('planDeletePreset', () => {
  it('不存在的专家返回 not-found', () => {
    expect(planDeletePreset({ exists: false, status: 'draft', versionStatuses: [] })).toEqual({
      kind: 'not-found',
    });
  });

  it('已发布专家不可直接删除', () => {
    expect(
      planDeletePreset({ exists: true, status: 'published', versionStatuses: ['published'] }),
    ).toEqual({
      kind: 'must-be-draft',
    });
  });

  it('含已发布版本的草稿专家保留历史', () => {
    expect(
      planDeletePreset({ exists: true, status: 'draft', versionStatuses: ['draft', 'published'] }),
    ).toEqual({ kind: 'must-preserve-history' });
  });

  it('从未发布且仅含草稿版本的专家允许删除', () => {
    expect(planDeletePreset({ exists: true, status: 'draft', versionStatuses: ['draft'] })).toEqual(
      {
        kind: 'delete',
      },
    );
  });

  it('已禁用专家允许删除全部版本历史', () => {
    expect(
      planDeletePreset({
        exists: true,
        status: 'disabled',
        versionStatuses: ['draft', 'published'],
      }),
    ).toEqual({ kind: 'delete' });
  });
});
