/**
 * @file 目录列表视图单测
 * @desc 当前版本与待发布草稿取创建时间最新项，待发布草稿须晚于最新已发布；禁用专家仍归入已禁用
 * @author TraeCode
 */
import { describe, expect, it } from 'vitest';

import type { ExtensionVersion, Preset } from '../../src/contracts/catalog';
import {
  extensionDisplayName,
  extensionSource,
  networkHosts,
  presetRow,
  presetRows,
} from '../../src/lib/catalog-view';

const preset = (status: string, versions: Preset['versions']): Preset => ({
  presetId: 'p',
  displayName: '示例',
  status,
  versions,
});

const version = (
  versionNo: string,
  status: string,
  createdAt: string,
): Preset['versions'][number] => ({
  version: versionNo,
  status,
  sha256: '',
  createdAt,
  submittedBy: null,
});

describe('presetRow', () => {
  it('已发布专家取最新已发布版本，并单独标出最新草稿', () => {
    const row = presetRow(
      preset('published', [
        version('1.0.0', 'published', '2026-01-01T00:00:00Z'),
        version('1.2.0', 'published', '2026-03-01T00:00:00Z'),
        version('1.3.0', 'draft', '2026-02-01T00:00:00Z'),
        version('1.4.0', 'draft', '2026-04-01T00:00:00Z'),
      ]),
    );
    expect(row.bucket).toBe('published');
    expect(row.current?.version).toBe('1.2.0');
    expect(row.draft?.version).toBe('1.4.0');
    expect(row.updatedAt).toBe('2026-04-01T00:00:00Z');
  });

  it('禁用优先于已发布版本', () => {
    const row = presetRow(
      preset('disabled', [version('1.0.0', 'published', '2026-01-01T00:00:00Z')]),
    );
    expect(row.bucket).toBe('disabled');
    expect(row.current?.version).toBe('1.0.0');
  });

  it('没有已发布版本时归入仅草稿', () => {
    expect(
      presetRow(preset('draft', [version('0.1.0', 'draft', '2026-01-01T00:00:00Z')])).bucket,
    ).toBe('draft');
  });

  it('创建时间不晚于最新已发布版本的遗留草稿不算待发布', () => {
    const row = presetRow(
      preset('published', [
        version('1.2.0', 'draft', '2026-11-21T17:45:50.594Z'),
        version('1.3.0', 'published', '2026-11-21T18:18:39.272Z'),
      ]),
    );
    expect(row.bucket).toBe('published');
    expect(row.current?.version).toBe('1.3.0');
    expect(row.draft).toBeNull();
  });
});

describe('presetRows', () => {
  it('按最近版本时间倒序', () => {
    const older = preset('published', [version('1.0.0', 'published', '2026-01-01T00:00:00Z')]);
    const newer = preset('draft', [version('0.2.0', 'draft', '2026-05-01T00:00:00Z')]);
    const rows = presetRows([
      { ...older, presetId: 'older' },
      { ...newer, presetId: 'newer' },
    ]);
    expect(rows.map((row) => row.preset.presetId)).toEqual(['newer', 'older']);
  });
});

describe('extensionSource / networkHosts', () => {
  const base: ExtensionVersion = {
    version: '1.0.0',
    status: 'draft',
    sha256: '',
    size: 1,
    createdAt: '2026-01-01T00:00:00Z',
    origin: 'upstream',
    upstreamRepo: 'github.com/acme/tool',
    upstreamVersion: 'v1.0.0',
    license: null,
    siblingPackages: null,
    submittedBy: null,
  };

  it('上游带来源仓库与版本，原创只写原创', () => {
    expect(extensionSource(base)).toBe('github.com/acme/tool · v1.0.0');
    expect(extensionSource({ ...base, origin: 'original' })).toBe('原创');
    expect(extensionSource(null)).toBe('—');
  });

  it('只收集字符串形式的网络声明', () => {
    expect(networkHosts({ permissions: { network: ['https://a.example', 1, ''] } })).toEqual([
      'https://a.example',
    ]);
    expect(networkHosts(null)).toEqual([]);
  });
});

describe('extensionDisplayName', () => {
  it('uses the package name when the display name is missing or blank', () => {
    expect(extensionDisplayName({ displayName: null, name: '@acme/tool' })).toBe('@acme/tool');
    expect(extensionDisplayName({ displayName: '  ', name: 'my-skill' })).toBe('my-skill');
  });

  it('trims and preserves a configured display name', () => {
    expect(extensionDisplayName({ displayName: '  My Tool  ', name: 'my-tool' })).toBe('My Tool');
  });
});
