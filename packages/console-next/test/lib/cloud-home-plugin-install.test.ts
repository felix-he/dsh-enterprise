/**
 * @file 云 home 插件安装条解析
 * @desc 空输入、精确命中、大小写、仅展示名、已装分支。
 * @author felix-he
 */
import { describe, expect, it } from 'vitest';

import {
  pluginInstallErrorMessage,
  resolvePluginInstallInput,
  shouldOpenPluginSearchPopover,
  type PublishedPluginSearchHit,
} from '../../src/lib/cloud-home-plugin-install';

const hits: PublishedPluginSearchHit[] = [
  { name: 'my-plugin', displayName: 'My Plugin', version: '1.0.0' },
];

describe('shouldOpenPluginSearchPopover', () => {
  it('空与空白不展开', () => {
    expect(shouldOpenPluginSearchPopover('')).toBe(false);
    expect(shouldOpenPluginSearchPopover('   ')).toBe(false);
  });

  it('有关键字可展开', () => {
    expect(shouldOpenPluginSearchPopover('my')).toBe(true);
  });
});

describe('resolvePluginInstallInput', () => {
  const installed = new Set(['existing-pkg']);

  it('空输入', () => {
    expect(resolvePluginInstallInput('  ', hits, installed)).toEqual({ kind: 'empty' });
  });

  it('已装', () => {
    expect(resolvePluginInstallInput('existing-pkg', hits, installed)).toEqual({
      kind: 'already-installed',
      name: 'existing-pkg',
    });
  });

  it('精确命中', () => {
    expect(resolvePluginInstallInput('my-plugin', hits, installed)).toEqual({
      kind: 'install',
      name: 'my-plugin',
    });
  });

  it('大小写不一致不算命中', () => {
    expect(resolvePluginInstallInput('My-Plugin', hits, installed)).toEqual({
      kind: 'not-published',
      name: 'My-Plugin',
    });
  });

  it('仅展示名在浮层可见但不算安装命中', () => {
    expect(resolvePluginInstallInput('My Plugin', hits, installed)).toEqual({
      kind: 'not-published',
      name: 'My Plugin',
    });
  });
});

describe('pluginInstallErrorMessage', () => {
  it('未发布与已装文案', () => {
    expect(pluginInstallErrorMessage({ kind: 'not-published', name: 'x' })).toBe(
      '没有已发布的插件「x」',
    );
    expect(pluginInstallErrorMessage({ kind: 'already-installed', name: 'x' })).toBe(
      '该 home 已安装「x」',
    );
    expect(pluginInstallErrorMessage({ kind: 'install', name: 'x' })).toBeNull();
  });
});
