/**
 * @file 专家详情子页签
 * @desc renderToStaticMarkup 覆盖切换项、通栏简介与版本页属性、人格能力阅读区文案。
 * @author TraeCode
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { PresetSheetAttrGrid } from '../../../src/components/presets/preset-sheet/PresetSheetAttrGrid';
import { PresetSheetContextBar } from '../../../src/components/presets/preset-sheet/PresetSheetContextBar';
import { TooltipProvider } from '../../../src/components/ui/tooltip';
import { PresetSheetCapability } from '../../../src/components/presets/preset-sheet/PresetSheetCapability';
import { PRESET_DETAIL_NAV } from '../../../src/components/presets/preset-sheet/nav';
import { PresetSheetPersona } from '../../../src/components/presets/preset-sheet/PresetSheetPersona';
import { ENTERPRISE_PUBLISH_PRESET_ID, type PresetRow } from '../../../src/lib/catalog-view';
import type { PresetVersionDetail } from '../../../src/contracts/catalog';

const mockDetail: PresetVersionDetail = {
  presetId: 'demo',
  version: '1.0.0',
  status: 'published',
  sha256: 'a'.repeat(64),
  size: 100,
  bundlePath: 'bundles/demo/1.0.0.tar',
  createdAt: '2024-01-01T00:00:00.000Z',
  submittedBy: null,
  parentVersionId: null,
  name: '演示',
  description: '说明',
  persona: null,
  declaration: 'ok',
  plugins: [
    {
      id: 'publish-tools',
      packageName: '@local/enterprise-publish',
      origin: 'bundled',
      role: null,
      configSummary: null,
    },
  ],
  skills: [],
  tools: [
    {
      name: 'preset_submit',
      description: '提交工具',
      pluginId: 'publish-tools',
      parameters: [{ name: 'presetId', type: 'string', required: true, description: 'id' }],
    },
  ],
  toolsManifest: 'present',
};

const publishedRow: PresetRow = {
  preset: {
    presetId: 'demo',
    displayName: 'demo',
    status: 'published',
    profile: null,
    versions: [
      {
        version: '1.0.0',
        status: 'published',
        sha256: 'a'.repeat(64),
        createdAt: '2024-01-01T00:00:00.000Z',
        submittedBy: null,
      },
    ],
  },
  current: {
    version: '1.0.0',
    status: 'published',
    sha256: 'a'.repeat(64),
    createdAt: '2024-01-01T00:00:00.000Z',
    submittedBy: null,
  },
  draft: null,
  updatedAt: '2024-01-01T00:00:00.000Z',
  bucket: 'published',
};

function renderWithTooltip(node: ReturnType<typeof createElement>) {
  return renderToStaticMarkup(createElement(TooltipProvider, null, node));
}

const publishExpertRow: PresetRow = {
  ...publishedRow,
  preset: { ...publishedRow.preset, presetId: ENTERPRISE_PUBLISH_PRESET_ID },
};

describe('PresetSheet 阅读区', () => {
  it('三个切换项文案', () => {
    expect(PRESET_DETAIL_NAV.map((item) => item.label)).toEqual(['人格', '能力', '版本']);
  });

  it('无人格时提示未声明', () => {
    const markup = renderToStaticMarkup(createElement(PresetSheetPersona, { detail: mockDetail }));
    expect(markup).toContain('该版本未声明人格');
  });

  it('能力列表含工具名与包内插件分组', () => {
    const markup = renderToStaticMarkup(
      createElement(PresetSheetCapability, { detail: mockDetail }),
    );
    expect(markup).toContain('preset_submit');
    expect(markup).toContain('包内插件');
    expect(markup).toContain('publish-tools');
  });

  it('版本页属性列表标签齐全且指纹为完整 sha', () => {
    const markup = renderWithTooltip(
      createElement(PresetSheetAttrGrid, { row: publishedRow, detail: mockDetail }),
    );
    expect(markup).toContain('状态');
    expect(markup).toContain('当前版本');
    expect(markup).toContain('草稿版本');
    expect(markup).toContain('版本数');
    expect(markup).toContain('最近更新');
    expect(markup).toContain('包体大小');
    expect(markup).toContain('包路径');
    expect(markup.indexOf('包路径')).toBeGreaterThan(markup.indexOf('包体大小'));
    expect(markup).toContain('bundles/demo/1.0.0.tar');
    expect(markup).toContain('下载');
    expect(markup).toContain('a'.repeat(64));
    expect(markup).not.toContain('overflow-wrap:anywhere');
  });

  it('通栏有简介时显示专家简介层', () => {
    const markup = renderWithTooltip(
      createElement(PresetSheetContextBar, {
        section: 'persona',
        onSectionChange: () => undefined,
        detail: mockDetail,
      }),
    );
    expect(markup).toContain('专家简介');
    expect(markup).toContain('说明');
    expect(markup).not.toContain('line-clamp-2');
    expect(markup).not.toContain('>状态<');
    expect(markup).not.toContain('>指纹<');
    expect(markup).not.toContain('>已授权<');
  });

  it('通栏无简介时不渲染专家简介标签', () => {
    const markup = renderWithTooltip(
      createElement(PresetSheetContextBar, {
        section: 'persona',
        onSectionChange: () => undefined,
        detail: { ...mockDetail, description: null },
      }),
    );
    expect(markup).not.toContain('专家简介');
  });

  it('enterprise-publish 不展示已授权且标识在指纹之前', () => {
    const markup = renderWithTooltip(
      createElement(PresetSheetAttrGrid, {
        row: publishExpertRow,
        detail: { ...mockDetail, presetId: ENTERPRISE_PUBLISH_PRESET_ID },
      }),
    );
    expect(markup).toContain('标识');
    expect(markup).toContain(ENTERPRISE_PUBLISH_PRESET_ID);
    expect(markup).not.toContain('已授权');
    expect(markup).not.toContain('个账号');
    expect(markup.indexOf('指纹')).toBeGreaterThan(markup.indexOf('标识'));
  });

  it('已发布专家已授权在指纹之后', () => {
    const markup = renderWithTooltip(
      createElement(PresetSheetAttrGrid, { row: publishedRow, detail: mockDetail }),
    );
    expect(markup.indexOf('已授权')).toBeGreaterThan(markup.indexOf('指纹'));
  });

  it('技能阅读区展示 properties 且 GFM 表渲染为 table，无重复 h2 标题', () => {
    const detail: PresetVersionDetail = {
      ...mockDetail,
      skills: [
        {
          name: 'trade-approval',
          description: '审批说明',
          properties: [
            { key: 'name', value: 'trade-approval' },
            { key: 'description', value: '审批说明' },
            { key: 'user-invocable', value: 'false' },
          ],
          body: '| 关键词 | 动作 |\n| --- | --- |\n| 审核 | 执行 |',
        },
      ],
      tools: [],
    };
    const markup = renderToStaticMarkup(createElement(PresetSheetCapability, { detail }));
    expect(markup).toContain('user-invocable');
    expect(markup).toContain('<table');
    expect(markup).not.toMatch(/<h2[^>]*>\s*trade-approval\s*<\/h2>/);
    expect(markup).not.toMatch(/<p class="mt-1 text-sm text-muted-foreground">审批说明<\/p>/);
    expect(markup).toContain('trade-approval');
  });
});
