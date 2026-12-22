// cmpSemver 单元测试：三段数字、prerelease 语义（数字/字母标识、前缀段、缺失）——
// 消费方对齐：server behind 拦截 / feed 漂移三态 / 官方检测对比、client-shell 检测决策矩阵
import { describe, expect, it } from 'vitest';
import { cmpSemver } from '../../src/util/semver.js';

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

  it('prerelease 数字标识递增（官方 feed 实测形态：rc.5 > rc.3）', () => {
    expect(cmpSemver('0.2.1-rc.5', '0.2.1-rc.3')).toBeGreaterThan(0);
    expect(cmpSemver('0.2.1-rc.3', '0.2.1-rc.5')).toBeLessThan(0);
    expect(cmpSemver('0.2.1-rc.5', '0.2.1-rc.5')).toBe(0);
  });

  it('prerelease 数字标识 < 字母标识；字母标识字典序（semver 规范）', () => {
    expect(cmpSemver('0.2.1-1', '0.2.1-alpha')).toBeLessThan(0);
    expect(cmpSemver('0.2.1-alpha', '0.2.1-beta')).toBeLessThan(0);
  });

  it('prerelease 点分逐段比较：前缀相同多一段者大', () => {
    expect(cmpSemver('0.2.1-rc', '0.2.1-rc.1')).toBeLessThan(0);
    expect(cmpSemver('0.2.1-rc.1', '0.2.1-rc')).toBeGreaterThan(0);
    expect(cmpSemver('0.2.1-rc.1', '0.2.1-rc.1')).toBe(0);
  });
});
