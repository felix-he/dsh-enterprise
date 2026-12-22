/**
 * @file 权益清单 revision 派生：禁用已发布专家的时间戳参与最大值
 */
import { describe, expect, it } from 'vitest';
import { maxEntitlementRevision } from '../../src/presets/entitlement-revision.js';

describe('maxEntitlementRevision', () => {
  it('空输入为 0', () => {
    expect(
      maxEntitlementRevision({
        publishedRowTimestampsMs: [],
        grantCreatedAtMs: [],
        kbGrantMaxTsMs: 0,
        artifactCreatedAtMs: 0,
        disabledPublishedPresetUpdatedAtMs: [],
      }),
    ).toBe(0);
  });

  it('禁用已发布专家的 updatedAt 晚于其余输入时 revision 取禁用时间戳', () => {
    expect(
      maxEntitlementRevision({
        publishedRowTimestampsMs: [100, 200],
        grantCreatedAtMs: [150],
        kbGrantMaxTsMs: 180,
        artifactCreatedAtMs: 190,
        disabledPublishedPresetUpdatedAtMs: [9_999],
      }),
    ).toBe(9_999);
  });

  it('不传禁用时间戳时 revision 仍为其余输入的最大值', () => {
    expect(
      maxEntitlementRevision({
        publishedRowTimestampsMs: [100, 500],
        grantCreatedAtMs: [150],
        kbGrantMaxTsMs: 180,
        artifactCreatedAtMs: 190,
        disabledPublishedPresetUpdatedAtMs: [],
      }),
    ).toBe(500);
  });
});
