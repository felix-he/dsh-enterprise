/**
 * @file 已发布插件管理端关键字检索
 * @desc 排序桶与截断纯函数，不连库。
 * @author felix-he
 */
import { describe, expect, it } from 'vitest';

import {
  buildPublishedPluginSearchRows,
  latestPublishedVersion,
  rankAndLimitPluginSearch,
  type PluginSearchEntry,
  type PluginSearchVersionRow,
} from '../../src/extensions/plugin-search.js';

describe('latestPublishedVersion', () => {
  it('取组内第一个 published', () => {
    const versions: PluginSearchVersionRow[] = [
      { version: '2.0.0', status: 'published' },
      { version: '1.0.0', status: 'published' },
    ];
    expect(latestPublishedVersion(versions)).toBe('2.0.0');
  });

  it('无 published 返回 null', () => {
    expect(latestPublishedVersion([{ version: '1.0.0', status: 'draft' }])).toBeNull();
  });
});

describe('buildPublishedPluginSearchRows', () => {
  it('仅 plugin 且至少一个 published', () => {
    const entries: PluginSearchEntry[] = [
      { id: 'a', type: 'plugin', name: 'p1', displayName: 'P1' },
      { id: 'b', type: 'skill', name: 's1', displayName: 'S1' },
      { id: 'c', type: 'plugin', name: 'draft-only', displayName: 'D' },
    ];
    const map = new Map<string, PluginSearchVersionRow[]>([
      ['a', [{ version: '1.0.0', status: 'published' }]],
      ['c', [{ version: '0.1.0', status: 'draft' }]],
    ]);
    expect(buildPublishedPluginSearchRows(entries, map)).toEqual([
      { name: 'p1', displayName: 'P1', version: '1.0.0' },
    ]);
  });
});

describe('rankAndLimitPluginSearch', () => {
  const rows = [
    { name: 'alpha-tools', displayName: 'Alpha', version: '1.0.0' },
    { name: 'beta-pack', displayName: 'Beta Pack', version: '2.0.0' },
    { name: 'gamma', displayName: 'tools helper', version: '1.0.0' },
    { name: 'other', displayName: 'Other', version: '1.0.0' },
  ];

  it('精确包名优先于前缀与包含', () => {
    const out = rankAndLimitPluginSearch(rows, 'gamma');
    expect(out[0]?.name).toBe('gamma');
  });

  it('包名前缀优于仅展示名包含', () => {
    const out = rankAndLimitPluginSearch(rows, 'tool');
    const names = out.map((r) => r.name);
    expect(names.indexOf('alpha-tools')).toBeLessThan(names.indexOf('gamma'));
  });

  it('展示名子串可命中', () => {
    const out = rankAndLimitPluginSearch(rows, 'pack');
    expect(out.some((r) => r.name === 'beta-pack')).toBe(true);
  });

  it('最多 8 条且同级按 name 排序', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      name: `plug-${String(i).padStart(2, '0')}`,
      displayName: 'x',
      version: '1.0.0',
    }));
    const out = rankAndLimitPluginSearch(many, 'plug');
    expect(out).toHaveLength(8);
    expect(out[0]?.name).toBe('plug-00');
    expect(out[7]?.name).toBe('plug-07');
  });
});
