/**
 * @file 已保存提供商 UI 片段单测
 * @author felix-he
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { SavedProvidersTable } from '../../../src/components/model/SavedProvidersTable';
import type { AdminSavedProvider } from '../../../src/contracts/model-providers';
import {
  mapProviderFieldError,
  MODEL_PROVIDER_SERVER_ERRORS,
} from '../../../src/lib/model-provider-form';

const SAMPLE: AdminSavedProvider[] = [
  {
    kind: 'catalog',
    providerId: 'anthropic',
    displayName: 'Anthropic',
    protocol: 'anthropic-messages',
    baseUrl: 'https://api.anthropic.com',
    apiKeyEnv: 'ANTHROPIC_API_KEY',
    apiKeySaved: true,
    models: [{ id: 'claude-3', inputTypes: ['text'] }],
  },
  {
    kind: 'custom',
    providerId: 'my-gw',
    displayName: 'My GW',
    protocol: 'openai-completions',
    baseUrl: 'https://gw.local/v1',
    apiKeyEnv: 'MY_GW_API_KEY',
    apiKeySaved: false,
    models: [
      { id: 'm1', inputTypes: ['text'] },
      { id: 'm2', inputTypes: ['text', 'image'] },
    ],
  },
];

describe('SavedProvidersTable', () => {
  it('渲染 kind 列与模型数', () => {
    const markup = renderToStaticMarkup(
      createElement(SavedProvidersTable, {
        providers: SAMPLE,
        status: 'ready',
        refreshing: false,
        onRetry: () => undefined,
        onEdit: () => undefined,
        onDelete: () => undefined,
      }),
    );
    expect(markup).toContain('目录内');
    expect(markup).toContain('自定义');
    expect(markup).toContain('my-gw');
    expect(markup).toContain('>2<');
  });
});

describe('mapProviderFieldError', () => {
  it('409 冲突文案映射 providerId', () => {
    const mapped = mapProviderFieldError(MODEL_PROVIDER_SERVER_ERRORS.providerIdDup);
    expect(mapped?.name).toBe('providerId');
    expect(mapped?.message).toContain('不能重复');
  });
});

describe('探测按钮文案', () => {
  it('模型区组件含「获取可用模型」', () => {
    const file = resolve(__dirname, '../../../src/components/model/ModelProviderModelsSection.tsx');
    const src = readFileSync(file, 'utf8');
    expect(src).toContain('获取可用模型');
    expect(src).toContain('模型目录');
  });
});
