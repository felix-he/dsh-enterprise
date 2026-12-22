/**
 * @file 默认模型表单：只允许已声明的提供商、模型与档位提交
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { DefaultModelEditor } from '../../src/components/model/DefaultModelCard';
import type { AdminSavedProvider } from '../../src/contracts/model-providers';
import { defaultModelCanSubmit, initialDefaultModel } from '../../src/lib/default-model-form';

function submitButtonOpenTag(markup: string): string | undefined {
  return markup.match(/<button[^>]*type="submit"[^>]*>/)?.[0];
}

/** 只认 submit 按钮上的 disabled 属性，不把 Tailwind 的 disabled: 算进去 */
function submitButtonHasDisabledAttr(markup: string): boolean {
  const tag = submitButtonOpenTag(markup);
  if (!tag) return false;
  return /(?:^|\s)disabled(?:\s|=|>)/.test(tag);
}

function clearButtonOpenTag(markup: string): string | undefined {
  return markup.match(/<button[^>]*>清除默认模型<\/button>/)?.[0];
}

function clearButtonHasDisabledAttr(markup: string): boolean {
  const tag = clearButtonOpenTag(markup);
  if (!tag) return false;
  return /(?:^|\s)disabled(?:\s|=|>)/.test(tag);
}

const providers: AdminSavedProvider[] = [
  {
    kind: 'custom',
    providerId: 'my-gw',
    displayName: '网关',
    protocol: 'openai-completions',
    baseUrl: 'https://gw.example/v1',
    apiKeyEnv: 'MY_GW_API_KEY',
    apiKeySaved: true,
    models: [
      {
        id: 'gpt-4o',
        inputTypes: ['text'],
        reasoningEfforts: [{ level: 'high', sendValue: 'high' }],
      },
      { id: 'plain', inputTypes: ['text'] },
    ],
  },
];

describe('defaultModelCanSubmit', () => {
  it('合法三字段可提交', () => {
    expect(
      defaultModelCanSubmit(providers, {
        provider: 'my-gw',
        model: 'gpt-4o',
        reasoningEffort: 'high',
      }),
    ).toBe(true);
  });

  it('缺字段、未知组合、未声明档位不可提交', () => {
    expect(
      defaultModelCanSubmit(providers, { provider: 'my-gw', model: 'gpt-4o', reasoningEffort: '' }),
    ).toBe(false);
    expect(
      defaultModelCanSubmit(providers, {
        provider: 'missing',
        model: 'gpt-4o',
        reasoningEffort: 'high',
      }),
    ).toBe(false);
    expect(
      defaultModelCanSubmit(providers, {
        provider: 'my-gw',
        model: 'plain',
        reasoningEffort: 'high',
      }),
    ).toBe(false);
  });

  it('已保存值不在当前文档时表单留空', () => {
    expect(
      initialDefaultModel(providers, {
        provider: 'gone',
        model: 'gpt-4o',
        reasoningEffort: 'high',
      }),
    ).toEqual({ provider: '', model: '', reasoningEffort: '' });
  });
});

describe('DefaultModelEditor', () => {
  it('显示已保存值，未选齐时保存按钮不可用', () => {
    const markup = renderToStaticMarkup(
      createElement(DefaultModelEditor, {
        providers,
        saved: { provider: 'my-gw', model: 'gpt-4o', reasoningEffort: 'high' },
        value: { provider: 'my-gw', model: 'gpt-4o', reasoningEffort: '' },
        submitting: false,
        clearing: false,
        saveError: null,
        onChange: () => undefined,
        onSubmit: () => undefined,
        onClear: () => undefined,
      }),
    );
    expect(markup).toContain('当前已保存：');
    expect(markup).toContain('my-gw / gpt-4o / high');
    expect(submitButtonHasDisabledAttr(markup)).toBe(true);
    expect(markup).toContain('保存默认模型');
  });

  it('三字段合法时保存按钮可点', () => {
    const markup = renderToStaticMarkup(
      createElement(DefaultModelEditor, {
        providers,
        saved: { provider: 'my-gw', model: 'gpt-4o', reasoningEffort: 'high' },
        value: { provider: 'my-gw', model: 'gpt-4o', reasoningEffort: 'high' },
        submitting: false,
        clearing: false,
        saveError: null,
        onChange: () => undefined,
        onSubmit: () => undefined,
        onClear: () => undefined,
      }),
    );
    expect(submitButtonHasDisabledAttr(markup)).toBe(false);
  });

  it('尚无已保存值时清除按钮禁用，已保存时可点', () => {
    const unsaved = renderToStaticMarkup(
      createElement(DefaultModelEditor, {
        providers,
        saved: null,
        value: { provider: '', model: '', reasoningEffort: '' },
        submitting: false,
        clearing: false,
        saveError: null,
        onChange: () => undefined,
        onSubmit: () => undefined,
        onClear: () => undefined,
      }),
    );
    expect(unsaved).toContain('清除默认模型');
    expect(clearButtonHasDisabledAttr(unsaved)).toBe(true);

    const saved = renderToStaticMarkup(
      createElement(DefaultModelEditor, {
        providers,
        saved: { provider: 'my-gw', model: 'gpt-4o', reasoningEffort: 'high' },
        value: { provider: 'my-gw', model: 'gpt-4o', reasoningEffort: 'high' },
        submitting: false,
        clearing: false,
        saveError: null,
        onChange: () => undefined,
        onSubmit: () => undefined,
        onClear: () => undefined,
      }),
    );
    expect(clearButtonHasDisabledAttr(saved)).toBe(false);
  });
});

describe('deleteDefaultModel', () => {
  it('清除走管理员 DELETE', async () => {
    const { deleteDefaultModel } = await import('../../src/contracts/model-profile');
    const apiSpy = vi
      .spyOn(await import('../../src/api'), 'api')
      .mockResolvedValue({ defaultModel: null });
    await deleteDefaultModel();
    expect(apiSpy).toHaveBeenCalledWith('/api/admin/model-profile/default-model', {
      method: 'DELETE',
    });
    apiSpy.mockRestore();
  });
});

describe('putDefaultModel', () => {
  it('保存走管理员 PUT', async () => {
    const { putDefaultModel } = await import('../../src/contracts/model-profile');
    const apiSpy = vi.spyOn(await import('../../src/api'), 'api').mockResolvedValue({
      provider: 'my-gw',
      model: 'gpt-4o',
      reasoningEffort: 'high',
    });
    await putDefaultModel({ provider: 'my-gw', model: 'gpt-4o', reasoningEffort: 'high' });
    expect(apiSpy).toHaveBeenCalledWith('/api/admin/model-profile/default-model', {
      method: 'PUT',
      body: { provider: 'my-gw', model: 'gpt-4o', reasoningEffort: 'high' },
    });
    apiSpy.mockRestore();
  });
});
