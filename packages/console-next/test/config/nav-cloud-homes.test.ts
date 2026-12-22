/**
 * @file 云端导航项
 * @desc 「发布」组中云端位于桌面安装包与装配包之间。
 * @author felix-he
 */
import { describe, expect, it } from 'vitest';

import { NAV_GROUPS } from '../../src/config/nav';

describe('NAV_GROUPS 云端', () => {
  it('发布组顺序与 path', () => {
    const publish = NAV_GROUPS.find((g) => g.label === '发布');
    expect(publish).toBeDefined();
    const paths = publish!.items.map((i) => i.path);
    expect(paths).toEqual(['/desktop', '/cloud-homes', '/artifacts']);
    expect(publish!.items.map((i) => i.label)).toEqual(['桌面安装包', '云端服务', '装配包']);
  });
});
