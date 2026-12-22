/**
 * @file 专家账号授权：作者不转移，机器通道不自动授权，enterprise-publish 不进清单
 */
import { describe, expect, it } from 'vitest';
import {
  ENTERPRISE_PUBLISH_PRESET_ID,
  authorFromSubmissions,
  shouldApplyAuthorGrant,
  visiblePresetIds,
} from '../../src/presets/access.js';

const t = (iso: string) => new Date(iso);
const author = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const other = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

describe('authorFromSubmissions', () => {
  it('作者是最早的非空 submitted_by，后续提交不转移', () => {
    expect(
      authorFromSubmissions([
        { submittedBy: null, createdAt: t('2026-01-01T00:00:00.000Z') },
        { submittedBy: author, createdAt: t('2026-01-02T00:00:00.000Z') },
        { submittedBy: other, createdAt: t('2026-01-03T00:00:00.000Z') },
      ]),
    ).toBe(author);
  });

  it('只有机器通道时没有作者', () => {
    expect(
      authorFromSubmissions([
        { submittedBy: null, createdAt: t('2026-01-01T00:00:00.000Z') },
        { submittedBy: null, createdAt: t('2026-01-02T00:00:00.000Z') },
      ]),
    ).toBeNull();
  });
});

describe('shouldApplyAuthorGrant', () => {
  it('第一次确定作者时授权一次；管理员收回后不再自动加回', () => {
    expect(shouldApplyAuthorGrant(author, false)).toBe(true);
    expect(shouldApplyAuthorGrant(author, true)).toBe(false);
    expect(shouldApplyAuthorGrant(null, false)).toBe(false);
  });
});

describe('visiblePresetIds', () => {
  const published = ['expert-a', 'expert-machine', ENTERPRISE_PUBLISH_PRESET_ID];

  it('作者在授权中可见，另一账号不可见；机器通道发布的专家两边都不可见', () => {
    const grants = [{ presetId: 'expert-a', accountId: author }];
    expect(visiblePresetIds(published, author, grants)).toEqual(['expert-a']);
    expect(visiblePresetIds(published, other, grants)).toEqual([]);
  });

  it('授予另一账号、收回作者后清单随之变化，enterprise-publish 仍不出现', () => {
    const grants = [
      { presetId: 'expert-a', accountId: other },
      { presetId: ENTERPRISE_PUBLISH_PRESET_ID, accountId: other },
    ];
    expect(visiblePresetIds(published, author, grants)).toEqual([]);
    expect(visiblePresetIds(published, other, grants)).toEqual(['expert-a']);
  });
});
