/**
 * @file 专家列表卡
 * @desc renderToStaticMarkup 覆盖专家列两行截断、合并版本列与表头列名。
 * @author TraeCode
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { PresetListCard } from '../../../src/components/presets/PresetListCard';
import type { PresetRow } from '../../../src/lib/catalog-view';

const UNIQUE_DESCRIPTION = '仅供搜索不应出现在列表简介片段';

const publishedWithDraft: PresetRow = {
  preset: {
    presetId: 'expert-alpha',
    displayName: 'alpha-fallback',
    status: 'published',
    profile: {
      name: 'Alpha 专家',
      description: UNIQUE_DESCRIPTION,
    },
    versions: [
      {
        version: '2.0.0',
        status: 'published',
        sha256: 'a'.repeat(64),
        createdAt: '2024-06-01T00:00:00.000Z',
        submittedBy: null,
      },
      {
        version: '2.1.0',
        status: 'draft',
        sha256: 'b'.repeat(64),
        createdAt: '2024-07-01T00:00:00.000Z',
        submittedBy: null,
      },
    ],
  },
  current: {
    version: '2.0.0',
    status: 'published',
    sha256: 'a'.repeat(64),
    createdAt: '2024-06-01T00:00:00.000Z',
    submittedBy: null,
  },
  draft: {
    version: '2.1.0',
    status: 'draft',
    sha256: 'b'.repeat(64),
    createdAt: '2024-07-01T00:00:00.000Z',
    submittedBy: null,
  },
  updatedAt: '2024-07-01T00:00:00.000Z',
  bucket: 'published',
};

const draftOnly: PresetRow = {
  preset: {
    presetId: 'expert-beta',
    displayName: 'beta-fallback',
    status: 'draft',
    profile: { name: 'Beta 仅草稿', description: null },
    versions: [
      {
        version: '0.3.0',
        status: 'draft',
        sha256: 'c'.repeat(64),
        createdAt: '2024-05-01T00:00:00.000Z',
        submittedBy: null,
      },
    ],
  },
  current: null,
  draft: {
    version: '0.3.0',
    status: 'draft',
    sha256: 'c'.repeat(64),
    createdAt: '2024-05-01T00:00:00.000Z',
    submittedBy: null,
  },
  updatedAt: '2024-05-01T00:00:00.000Z',
  bucket: 'draft',
};

const noop = () => {};

function tableHeaders(markup: string): string[] {
  const thead = markup.match(/<thead[\s\S]*?<\/thead>/)?.[0] ?? '';
  return [...thead.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((match) =>
    match[1].replace(/<[^>]+>/g, '').trim(),
  );
}

function renderList(rows: PresetRow[]) {
  return renderToStaticMarkup(
    createElement(PresetListCard, {
      rows,
      status: 'ready',
      refreshing: false,
      onRetry: noop,
      onView: noop,
      onGrant: noop,
      onPublish: noop,
      onDisable: noop,
      onEnable: noop,
    }),
  );
}

describe('PresetListCard 列表', () => {
  it('已发布且有草稿：名称与标识、当前版本与草稿徽标，不展示简介', () => {
    const markup = renderList([publishedWithDraft]);
    const headers = tableHeaders(markup);

    expect(headers).toContain('版本');
    expect(headers).not.toContain('当前版本');
    expect(headers).not.toContain('草稿版本');
    expect(headers).not.toContain('版本数');

    expect(markup).toContain('Alpha 专家');
    expect(markup).toContain('expert-alpha');
    expect(markup).toContain('2.0.0');
    expect(markup).toContain('草稿 2.1.0');
    expect(markup).not.toContain(UNIQUE_DESCRIPTION);
  });

  it('仅草稿：当前版本为占位线与草稿徽标', () => {
    const markup = renderList([draftOnly]);

    expect(markup).toContain('Beta 仅草稿');
    expect(markup).toContain('expert-beta');
    expect(markup).toContain('草稿 0.3.0');
    expect(markup).toMatch(/—[\s\S]*草稿 0\.3\.0/);
  });

  it('页脚摘要仍统计待发布草稿', () => {
    const markup = renderList([publishedWithDraft, draftOnly]);
    expect(markup).toContain('草稿版本待发布');
  });
});
