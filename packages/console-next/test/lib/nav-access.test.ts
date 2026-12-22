/**
 * @file 导航可见性单测
 * @desc 非管理员导航不含 adminOnly 的提供商目录与模型入口。
 * @author felix-he
 */
import { describe, expect, it } from 'vitest';

import { NAV_GROUPS } from '../../src/config/nav';
import { filterNavGroups, matchNavItem } from '../../src/lib/nav-access';

describe('filterNavGroups', () => {
  it('管理员保留提供商目录与模型', () => {
    const groups = filterNavGroups(NAV_GROUPS, 'admin');
    const paths = groups.flatMap((g) => g.items.map((i) => i.path));
    expect(paths).toContain('/provider-catalog');
    expect(paths).toContain('/model');
  });

  it('非管理员不含提供商目录与模型', () => {
    const groups = filterNavGroups(NAV_GROUPS, 'user');
    const paths = groups.flatMap((g) => g.items.map((i) => i.path));
    expect(paths).not.toContain('/provider-catalog');
    expect(paths).not.toContain('/model');
  });

  it('空清单仍合法', () => {
    const groups = filterNavGroups(NAV_GROUPS, 'user');
    expect(groups.some((g) => g.label === '内容')).toBe(true);
  });
});

describe('matchNavItem', () => {
  const groups = filterNavGroups(NAV_GROUPS, 'admin');

  it('装配包列表与详情', () => {
    expect(matchNavItem('/artifacts', groups)?.label).toBe('装配包');
    expect(matchNavItem('/artifacts/ent-distro/0.2.40', groups)?.label).toBe('装配包');
  });

  it('知识库与维护不互相抢占', () => {
    expect(matchNavItem('/kb', groups)?.label).toBe('知识库');
    expect(matchNavItem('/kb-maintain', groups)?.label).toBe('知识库维护');
    expect(matchNavItem('/kb-maintain/vault', groups)?.label).toBe('知识库维护');
    expect(matchNavItem('/kb-audit', groups)?.label).toBe('知识库访问');
  });

  it('总览', () => {
    expect(matchNavItem('/overview', groups)?.label).toBe('总览');
  });
});
