/**
 * @file 扩展详情子页签
 * @desc renderToStaticMarkup 覆盖通栏告警、属性格、审核与技能正文、能力未声明。
 * @author TraeCode
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { TooltipProvider } from '../../../src/components/ui/tooltip';
import { ExtensionSheetAttrGrid } from '../../../src/components/extensions/extension-sheet/ExtensionSheetAttrGrid';
import { ExtensionSheetCapability } from '../../../src/components/extensions/extension-sheet/ExtensionSheetCapability';
import { ExtensionSheetContextBar } from '../../../src/components/extensions/extension-sheet/ExtensionSheetContextBar';
import { ExtensionSheetReview } from '../../../src/components/extensions/extension-sheet/ExtensionSheetReview';
import { ExtensionSheetSkillBody } from '../../../src/components/extensions/extension-sheet/ExtensionSheetSkillBody';
import { ExtensionSheetVersions } from '../../../src/components/extensions/extension-sheet/ExtensionSheetVersions';
import {
  mergeVersionReview,
  versionHasReviewPayload,
} from '../../../src/components/extensions/extension-sheet/merge-version-review';
import { defaultExtensionSection } from '../../../src/components/extensions/extension-sheet/section';
import type {
  Extension,
  ExtensionDetail,
  ExtensionDetailVersion,
} from '../../../src/contracts/catalog';

const baseVersion: ExtensionDetailVersion = {
  version: '1.0.0',
  status: 'published',
  sha256: 'a'.repeat(64),
  size: 2048,
  createdAt: '2024-01-01T00:00:00.000Z',
  origin: 'original',
  upstreamRepo: null,
  upstreamVersion: null,
  license: 'MIT',
  siblingPackages: null,
  submittedBy: { id: 'u1', displayName: '甲' },
  downloadUrl: null,
  scan: 'clean',
  violations: [],
  dshhub: {},
  compatibilityCheck: {
    anchor: '0.2.0',
    range: '>=0.2.0',
    parsed: true,
    satisfied: true,
  },
};

const pluginDetail: ExtensionDetail = {
  id: 'ext-id',
  type: 'plugin',
  name: 'demo-plugin',
  displayName: '演示插件',
  description: '说明文本',
  createdAt: '2024-01-01T00:00:00.000Z',
  updatedAt: '2024-02-01T00:00:00.000Z',
  versions: [baseVersion],
};

function renderWithTooltip(node: ReturnType<typeof createElement>) {
  return renderToStaticMarkup(createElement(TooltipProvider, null, node));
}

const pluginExtension: Extension = {
  id: pluginDetail.id,
  type: 'plugin',
  name: pluginDetail.name,
  displayName: pluginDetail.displayName,
  description: pluginDetail.description,
  createdAt: pluginDetail.createdAt,
  updatedAt: pluginDetail.updatedAt,
  versions: [baseVersion],
};

describe('ExtensionSheet 阅读区', () => {
  it('未合并 review 时不算已有结论', () => {
    expect(versionHasReviewPayload('plugin', { ...baseVersion, scan: undefined })).toBe(false);
    expect(versionHasReviewPayload('plugin', { ...baseVersion, scan: 'clean' })).toBe(true);
    expect(
      versionHasReviewPayload('skill', {
        ...baseVersion,
        skillDocument: {
          body: '# x',
          properties: [],
          modelInvocation: 'undeclared',
          userInvocable: 'undeclared',
        },
      }),
    ).toBe(true);
  });

  it('review 刷新中不合并上一份 scan', () => {
    const priorViolations: ExtensionDetailVersion = {
      ...baseVersion,
      version: '0.9.0',
      scan: 'violations',
      violations: [{ path: '.credentials.yaml', rule: '凭据/身份/设置文件' }],
    };
    const merged = mergeVersionReview(
      { ...baseVersion, scan: undefined, violations: undefined },
      'plugin',
      {
        scan: 'violations',
        violations: priorViolations.violations!,
        dshhub: {},
        compatibilityCheck: baseVersion.compatibilityCheck!,
      },
      false,
    );
    expect(merged.scan).toBeUndefined();
    expect(merged.violations).toBeUndefined();
    const applied = mergeVersionReview(
      { ...baseVersion, scan: undefined },
      'plugin',
      {
        scan: 'clean',
        violations: [],
        dshhub: {},
        compatibilityCheck: baseVersion.compatibilityCheck!,
      },
      true,
    );
    expect(applied.scan).toBe('clean');
  });

  it('review 到达后 violations 默认分区为审核', () => {
    expect(defaultExtensionSection('plugin', { ...baseVersion, scan: undefined })).toBe(
      'capability',
    );
    expect(
      defaultExtensionSection('plugin', {
        ...baseVersion,
        status: 'published',
        scan: 'violations',
      }),
    ).toBe('review');
  });

  it('默认分区：技能正文、干净插件能力', () => {
    expect(defaultExtensionSection('skill', baseVersion)).toBe('body');
    expect(defaultExtensionSection('plugin', { ...baseVersion, scan: 'clean' })).toBe('capability');
    expect(defaultExtensionSection('plugin', { ...baseVersion, scan: 'violations' })).toBe(
      'review',
    );
  });

  it('版本属性按行展示桌面锚与兼容，指纹不缩写', () => {
    const markup = renderWithTooltip(
      createElement(ExtensionSheetAttrGrid, { extension: pluginExtension, version: baseVersion }),
    );
    expect(markup).toContain('桌面锚');
    expect(markup).toContain('兼容');
    expect(markup).toContain('0.2.0 · 兼容');
    expect(markup).toContain('a'.repeat(64));
    expect(markup).not.toContain('overflow-wrap:anywhere');
  });

  it('技能版本属性不含兼容与关联包', () => {
    const markup = renderWithTooltip(
      createElement(ExtensionSheetAttrGrid, {
        extension: { ...pluginExtension, type: 'skill' },
        version: baseVersion,
      }),
    );
    expect(markup).toContain('扩展 ID');
    expect(markup).not.toContain('桌面锚');
    expect(markup).not.toContain('关联包');
  });

  it('文档头不含完整属性与状态摘要行', () => {
    const markup = renderWithTooltip(
      createElement(ExtensionSheetContextBar, {
        section: 'review',
        onSectionChange: () => undefined,
        extension: pluginExtension,
        detail: pluginDetail,
        version: baseVersion,
      }),
    );
    expect(markup).toContain('审核');
    expect(markup.indexOf('能力')).toBeLessThan(markup.indexOf('审核'));
    expect(markup).not.toContain('扩展 ID');
    expect(markup).not.toContain('指纹');
    expect(markup).not.toContain('已上架');
  });

  it('review 未返回时不展示红线告警', () => {
    const version: ExtensionDetailVersion = {
      ...baseVersion,
      scan: 'violations',
      violations: [{ path: '.credentials.yaml', rule: '凭据/身份/设置文件' }],
    };
    const pending = renderWithTooltip(
      createElement(ExtensionSheetContextBar, {
        section: 'review',
        onSectionChange: () => undefined,
        extension: pluginExtension,
        detail: pluginDetail,
        version,
        reviewPending: true,
      }),
    );
    expect(pending).not.toContain('红线扫描未通过');
    const ready = renderWithTooltip(
      createElement(ExtensionSheetContextBar, {
        section: 'review',
        onSectionChange: () => undefined,
        extension: pluginExtension,
        detail: pluginDetail,
        version,
        reviewPending: false,
      }),
    );
    expect(ready).toContain('红线扫描未通过（1 项）');
  });

  it('版本页展示当前版本属性', () => {
    const markup = renderWithTooltip(
      createElement(ExtensionSheetVersions, {
        detail: pluginDetail,
        version: baseVersion,
        onSelectVersion: () => undefined,
      }),
    );
    expect(markup).toContain('扩展 ID');
    expect(markup).toContain('版本链');
    expect(markup).toContain('a'.repeat(64));
  });

  it('不兼容时兼容格用 text-danger', () => {
    const version: ExtensionDetailVersion = {
      ...baseVersion,
      compatibilityCheck: {
        anchor: '0.3.0',
        range: '<0.1.0',
        parsed: true,
        satisfied: false,
      },
    };
    const markup = renderWithTooltip(
      createElement(ExtensionSheetAttrGrid, { extension: pluginExtension, version }),
    );
    expect(markup).toContain('不兼容');
    expect(markup).toContain('text-danger');
    expect(markup).not.toContain('text-destructive');
  });

  it('提交人告警写明本版与首版', () => {
    const first: ExtensionDetailVersion = {
      ...baseVersion,
      version: '0.9.0',
      createdAt: '2023-01-01T00:00:00.000Z',
      submittedBy: { id: 'u0', displayName: '首版甲' },
    };
    const version: ExtensionDetailVersion = {
      ...baseVersion,
      submittedBy: { id: 'u2', displayName: '本版乙' },
    };
    const markup = renderWithTooltip(
      createElement(ExtensionSheetContextBar, {
        section: 'review',
        onSectionChange: () => undefined,
        extension: pluginExtension,
        detail: { ...pluginDetail, versions: [version, first] },
        version,
      }),
    );
    expect(markup).toContain('提交人与首版不同');
    expect(markup).toContain('本版本由本版乙提交，首版由首版甲提交。');
  });

  it('红线告警标题含项数', () => {
    const version: ExtensionDetailVersion = {
      ...baseVersion,
      scan: 'violations',
      violations: [{ path: '.credentials.yaml', rule: '凭据/身份/设置文件' }],
    };
    const markup = renderWithTooltip(
      createElement(ExtensionSheetContextBar, {
        section: 'review',
        onSectionChange: () => undefined,
        extension: pluginExtension,
        detail: { ...pluginDetail, versions: [version] },
        version,
      }),
    );
    expect(markup).toContain('红线扫描未通过（1 项）');
    expect(markup).toContain('这些凭据或运行时状态文件会阻止上架。');
  });

  it('干净扫描不写通过或安全', () => {
    const markup = renderToStaticMarkup(
      createElement(ExtensionSheetReview, { version: baseVersion }),
    );
    expect(markup).toContain('没有凭据或运行时状态文件');
    expect(markup).not.toContain('通过');
    expect(markup).not.toContain('安全');
  });

  it('scan 缺失时无凭据文案不出现', () => {
    const version = { ...baseVersion, scan: undefined };
    const markup = renderToStaticMarkup(
      createElement(ExtensionSheetReview, { version, reviewPending: false }),
    );
    expect(markup).toContain('没有可用的扫描结论');
    expect(markup).not.toContain('没有凭据或运行时状态文件');
  });

  it('review 等待时审核区骨架而非扫描文案', () => {
    const markup = renderToStaticMarkup(
      createElement(ExtensionSheetReview, { version: baseVersion, reviewPending: true }),
    );
    expect(markup).not.toContain('没有凭据或运行时状态文件');
    expect(markup).not.toContain('没有可用的扫描结论');
  });

  it('技能正文用属性表和 GFM 表，不画调用徽章', () => {
    const markup = renderToStaticMarkup(
      createElement(ExtensionSheetSkillBody, {
        skillDocument: {
          body: '| 关键词 | 动作 |\n| --- | --- |\n| 审核 | 执行 |',
          properties: [
            { key: 'name', value: 'trade-approval' },
            { key: 'user-invocable', value: 'false' },
          ],
          modelInvocation: 'allowed',
          userInvocable: 'disabled',
        },
      }),
    );
    expect(markup).toContain('user-invocable');
    expect(markup).toContain('<table');
    expect(markup).not.toContain('模型可主动调用');
    expect(markup).not.toContain('用户不可调用');
    expect(markup).not.toContain('模型调用未声明');
    expect(markup).not.toContain('aria-label="目录"');
  });

  it('技能正文有标题时左侧目录指向对应锚点', () => {
    const markup = renderToStaticMarkup(
      createElement(ExtensionSheetSkillBody, {
        skillDocument: {
          body: '# 总览\n\n## 0. 基本规则\n\n说明\n',
          properties: [],
          modelInvocation: 'undeclared',
          userInvocable: 'undeclared',
        },
      }),
    );
    expect(markup).toContain('aria-label="目录"');
    expect(markup).toContain('0. 基本规则');
    expect(markup).toContain('id="skill-h-总览"');
    expect(markup).toContain('id="skill-h-0-基本规则"');
    expect(markup.indexOf('id="skill-h-总览"')).toBeLessThan(
      markup.indexOf('id="skill-h-0-基本规则"'),
    );
  });

  it('能力区未声明', () => {
    const markup = renderToStaticMarkup(
      createElement(ExtensionSheetCapability, { version: { ...baseVersion, dshhub: {} } }),
    );
    expect(markup).toContain('未声明');
    expect(markup).toContain('未声明网络白名单');
  });
});
