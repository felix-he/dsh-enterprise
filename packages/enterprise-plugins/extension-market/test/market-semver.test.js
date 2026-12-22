/**
 * @file cmpSemver 单元测试（与 packages/shared/test/util/semver.test.ts 用例对齐）
 * @author felix-he
 */
import { describe, expect, it } from 'vitest';
import { cmpSemver, comparePluginVersions } from '../lib/market/semver.js';
import { marketEntryStatusText } from '../lib/market/status-text.js';

describe('cmpSemver', () => {
  it('三段数字比较（数字语义非字典序）', () => {
    expect(cmpSemver('0.2.0', '0.2.1')).toBeLessThan(0);
    expect(cmpSemver('0.3.0', '0.2.9')).toBeGreaterThan(0);
    expect(cmpSemver('1.0.0', '1.0.0')).toBe(0);
    expect(cmpSemver('0.10.0', '0.9.0')).toBeGreaterThan(0);
  });

  it('缺段补零', () => {
    expect(cmpSemver('0.2', '0.2.0')).toBe(0);
    expect(cmpSemver('1', '1.0.0')).toBe(0);
  });

  it('主干优先于 prerelease', () => {
    expect(cmpSemver('0.2.2-rc.1', '0.2.1')).toBeGreaterThan(0);
    expect(cmpSemver('0.2.1-rc.1', '0.2.1')).toBeLessThan(0);
    expect(cmpSemver('0.2.1', '0.2.1-rc.1')).toBeGreaterThan(0);
  });

  it('prerelease 数字标识递增', () => {
    expect(cmpSemver('0.2.1-rc.5', '0.2.1-rc.3')).toBeGreaterThan(0);
    expect(cmpSemver('0.2.1-rc.3', '0.2.1-rc.5')).toBeLessThan(0);
    expect(cmpSemver('0.2.1-rc.5', '0.2.1-rc.5')).toBe(0);
  });

  it('prerelease 数字标识 < 字母标识；字母标识字典序', () => {
    expect(cmpSemver('0.2.1-1', '0.2.1-alpha')).toBeLessThan(0);
    expect(cmpSemver('0.2.1-alpha', '0.2.1-beta')).toBeLessThan(0);
  });

  it('prerelease 点分逐段比较：前缀相同多一段者大', () => {
    expect(cmpSemver('0.2.1-rc', '0.2.1-rc.1')).toBeLessThan(0);
    expect(cmpSemver('0.2.1-rc.1', '0.2.1-rc')).toBeGreaterThan(0);
    expect(cmpSemver('0.2.1-rc.1', '0.2.1-rc.1')).toBe(0);
  });
});

describe('comparePluginVersions', () => {
  it('本机新于收录：cmp 为正', () => {
    expect(comparePluginVersions('0.5.56', '0.5.45')).toBeGreaterThan(0);
  });

  it('非法主版本段返回 null', () => {
    expect(comparePluginVersions('not.sem', '1.0.0')).toBeNull();
    expect(comparePluginVersions('1.0.0', 'bad')).toBeNull();
  });
});

describe('marketEntryStatusText', () => {
  it('本机更新状态句', () => {
    expect(
      marketEntryStatusText({
        installed: true,
        localAhead: true,
        installedVersion: '0.5.56',
        latestVersion: '0.5.45',
      }),
    ).toBe('已安装 v0.5.56 / 收录 v0.5.45，本机更新');
  });
});
