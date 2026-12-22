/**
 * @file preset bundle 下载文件名
 * @desc 保存名为 {presetId}-{version}.tar；Windows 非法文件名字符替为 -，标识与版本去空白后皆空时 bundle.tar。
 * @author TraeCode
 */
import { describe, expect, it } from 'vitest';

import { presetBundleDownloadFileName } from '../../src/contracts/catalog';

describe('presetBundleDownloadFileName', () => {
  it('标识与版本拼成 presetId-version.tar', () => {
    expect(presetBundleDownloadFileName('demo', '1.0.0')).toBe('demo-1.0.0.tar');
  });

  it('标识可含连字符', () => {
    expect(presetBundleDownloadFileName('my-preset', '2.1.0')).toBe('my-preset-2.1.0.tar');
  });

  it('非法文件名字符逐个替为连字符', () => {
    expect(presetBundleDownloadFileName('a/b', '1:0*0')).toBe('a-b-1-0-0.tar');
    expect(presetBundleDownloadFileName('id?', 'v<1>|2')).toBe('id--v-1--2.tar');
  });

  it('标识与版本去空白后皆空时回退 bundle.tar', () => {
    expect(presetBundleDownloadFileName('', '')).toBe('bundle.tar');
    expect(presetBundleDownloadFileName('   ', '   ')).toBe('bundle.tar');
  });
});
