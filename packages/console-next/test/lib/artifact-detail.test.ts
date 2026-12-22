/**
 * @file 装配包详情纯函数单测
 * @desc 路径编码、插件体积、适配锚文案、裁剪标量与清单摘要短显示。
 * @author felix
 */
import { describe, expect, it } from 'vitest';

import {
  artifactDetailPath,
  expandTrimConfigScalars,
  fileBelongsToPlugin,
  formatAnchorVerification,
  manifestSha256Short,
  pluginPackedSize,
} from '../../src/lib/artifact-detail';

describe('artifactDetailPath', () => {
  it('编码带点版本号与带斜杠文件', () => {
    const path = artifactDetailPath('ent-distro', '0.2.40');
    expect(path).toBe('/artifacts/ent-distro/0.2.40');
    const withDot = artifactDetailPath('a.b', '1.0.0-rc.1');
    expect(withDot).toBe('/artifacts/a.b/1.0.0-rc.1');
    const withFile = artifactDetailPath('ent', '1.0', 'enterprise/plugins/x/readme.md');
    expect(withFile).toBe('/artifacts/ent/1.0?file=enterprise%2Fplugins%2Fx%2Freadme.md');
    const decoded = new URL(withFile, 'http://x').searchParams.get('file');
    expect(decoded).toBe('enterprise/plugins/x/readme.md');
  });

  it('空 file 不带查询参数', () => {
    expect(artifactDetailPath('id', 'v', '')).toBe('/artifacts/id/v');
    expect(artifactDetailPath('id', 'v', '   ')).toBe('/artifacts/id/v');
  });
});

describe('pluginPackedSize', () => {
  const files = [
    { path: 'enterprise/plugins/foo/bar.js', size: 100 },
    { path: 'enterprise/presets/enterprise-publish/baz.js', size: 50 },
    { path: 'profiles/web/presets/legacy/qux.js', size: 30 },
    { path: 'other/foo/nested', size: 10 },
  ];

  it('三种布局前缀', () => {
    expect(pluginPackedSize(files, 'foo')).toBe(100);
    expect(pluginPackedSize(files, 'enterprise-publish')).toBe(50);
    expect(pluginPackedSize(files, 'legacy')).toBe(30);
  });

  it('对不上时为空', () => {
    expect(pluginPackedSize(files, 'missing')).toBeNull();
    expect(fileBelongsToPlugin('other/foo/nested', 'foo')).toBe(false);
  });

  it('合计为 0 时返回 0', () => {
    const zero = [{ path: 'enterprise/plugins/empty/.keep', size: 0 }];
    expect(pluginPackedSize(zero, 'empty')).toBe(0);
  });
});

describe('formatAnchorVerification', () => {
  it('待组成与失败态', () => {
    expect(formatAnchorVerification('1.0', null, 'pending')).toBe('—');
    expect(formatAnchorVerification('1.0', '1.0', 'composition-error')).toBe(
      '组成清单没有返回，适配锚未核对',
    );
  });

  it('双方 null、一致与不一致', () => {
    expect(formatAnchorVerification(null, null, 'ready')).toBe('登记与组成清单都未记录适配锚');
    expect(formatAnchorVerification('1.0', '1.0', 'ready')).toBe('适配锚与登记一致');
    expect(formatAnchorVerification('1.0', null, 'ready')).toBe(
      '适配锚不一致：登记 1.0，组成清单 未记录',
    );
    expect(formatAnchorVerification(null, '2.0', 'ready')).toBe(
      '适配锚不一致：登记 未记录，组成清单 2.0',
    );
  });
});

describe('expandTrimConfigScalars', () => {
  it('标量、null 与嵌套 JSON', () => {
    const rows = expandTrimConfigScalars({
      name: 'x',
      count: 3,
      on: true,
      empty: null,
      nested: { a: 1 },
      list: [1, 2],
    });
    expect(rows).toEqual([
      { key: 'name', display: 'x' },
      { key: 'count', display: '3' },
      { key: 'on', display: 'true' },
      { key: 'empty', display: '空' },
      { key: 'nested', display: '{"a":1}' },
      { key: 'list', display: '[1,2]' },
    ]);
  });
});

describe('manifestSha256Short', () => {
  it('前 12 位', () => {
    expect(manifestSha256Short('abcdef0123456789')).toBe('abcdef012345');
  });
});
