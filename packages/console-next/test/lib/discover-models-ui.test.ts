/**
 * @file 获取可用模型弹窗与接线文案单测
 * @author felix-he
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { mergeSelectedDiscoveredModels } from '../../src/lib/merge-discovered-models';
import { defaultModelRow } from '../../src/lib/model-provider-form';

describe('DiscoverModelsDialog', () => {
  it('含 §4.4 基线文案', () => {
    const file = resolve(__dirname, '../../src/components/model/DiscoverModelsDialog.tsx');
    const src = readFileSync(file, 'utf8');
    expect(src).toContain('选择要添加的模型');
    expect(src).toContain('以下是模型提供商的可用模型，勾选要添加的模型。');
    expect(src).toContain('搜索模型');
    expect(src).toContain('添加所选');
    expect(src).toContain('全选');
  });
});

describe('ModelProviderModelsSection 接线', () => {
  it('引用 resolveDiscoverModelIds 与弹窗', () => {
    const file = resolve(__dirname, '../../src/components/model/ModelProviderModelsSection.tsx');
    const src = readFileSync(file, 'utf8');
    expect(src).toContain('resolveDiscoverModelIds');
    expect(src).toContain('DiscoverModelsDialog');
    expect(src).not.toContain('将在下一项接入');
  });
});

describe('弹窗添加所选不重复', () => {
  it('并入已有 id 时只追加新 id', () => {
    const existing = [{ ...defaultModelRow(), id: 'a' }];
    const merged = mergeSelectedDiscoveredModels(existing, [{ id: 'b', inputTypes: ['text'] }]);
    expect(merged).toHaveLength(2);
    expect(merged.map((r) => r.id)).toEqual(['a', 'b']);
  });
});
