/**
 * @file 已保存提供商表单单测
 * @author felix-he
 */
import { describe, expect, it } from 'vitest';

import {
  defaultModelRow,
  emptyProviderFormValues,
  mapProviderFieldError,
  MODEL_PROVIDER_SERVER_ERRORS,
  modelProviderFormSchema,
  toUpsertPayload,
} from '../../src/lib/model-provider-form';

function modelWithReasoning(id: string, sendHigh = 'high') {
  return {
    ...defaultModelRow(),
    id,
    reasoningEnabled: true,
    reasoningEfforts: [
      { level: 'off', sendValue: '' },
      { level: 'high', sendValue: sendHigh },
    ],
  };
}

describe('toUpsertPayload', () => {
  it('catalog 与 custom 均写入 kind、models；开启推理的模型写入 models[].reasoningEfforts', () => {
    const base = {
      ...emptyProviderFormValues('catalog'),
      providerId: 'openai',
      displayName: 'OpenAI',
      baseUrl: 'https://api.example.com/v1',
      models: [modelWithReasoning('gpt-4')],
    };
    const catalog = toUpsertPayload({ ...base, kind: 'catalog' });
    expect(catalog.kind).toBe('catalog');
    expect(catalog.models[0]?.inputTypes).toEqual(['text']);
    expect(catalog.models[0]?.reasoningEfforts?.some((r) => r.level === 'high')).toBe(true);
    expect(catalog.reasoningEfforts).toBeUndefined();

    const custom = toUpsertPayload({ ...base, kind: 'custom', providerId: 'my-gw' });
    expect(custom.kind).toBe('custom');
    expect(custom.providerId).toBe('my-gw');
  });

  it('密钥留空不传 apiKey；clearApiKey 可单独带上', () => {
    const values = {
      ...emptyProviderFormValues('custom'),
      providerId: 'gw',
      displayName: 'GW',
      baseUrl: 'https://x',
      models: [{ ...defaultModelRow(), id: 'm1' }],
    };
    expect(toUpsertPayload(values)).not.toHaveProperty('apiKey');
    expect(toUpsertPayload({ ...values, apiKey: '  sk-test  ' }).apiKey).toBe('sk-test');
    expect(toUpsertPayload(values, { clearApiKey: true }).clearApiKey).toBe(true);
  });

  it('所有模型推理关闭时 models 不含 reasoningEfforts', () => {
    const values = {
      ...emptyProviderFormValues('custom'),
      providerId: 'gw',
      displayName: 'GW',
      baseUrl: 'https://x',
      models: [{ ...defaultModelRow(), id: 'm1', reasoningEnabled: false }],
    };
    expect(toUpsertPayload(values).models[0]?.reasoningEfforts).toBeUndefined();
  });

  it('解析 256K 上下文', () => {
    const values = {
      ...emptyProviderFormValues('custom'),
      providerId: 'gw',
      displayName: 'GW',
      baseUrl: 'https://x',
      models: [{ ...defaultModelRow(), id: 'm1', contextWindow: '256K' }],
    };
    expect(toUpsertPayload(values).models[0]?.contextWindow).toBe(256_000);
  });
});

describe('mapProviderFieldError', () => {
  it('冲突映射到 providerId', () => {
    expect(mapProviderFieldError(MODEL_PROVIDER_SERVER_ERRORS.providerIdDup)).toEqual({
      name: 'providerId',
      message: MODEL_PROVIDER_SERVER_ERRORS.providerIdDup,
    });
    expect(mapProviderFieldError(MODEL_PROVIDER_SERVER_ERRORS.catalogIdTaken)?.name).toBe(
      'providerId',
    );
  });
});

describe('modelProviderFormSchema', () => {
  it('至少一个模型且输入类型非空', () => {
    const values = {
      ...emptyProviderFormValues('custom'),
      providerId: 'a',
      displayName: 'A',
      baseUrl: 'https://x',
      models: [{ ...defaultModelRow(), id: 'm1', inputText: false, inputImage: false }],
    };
    expect(() => modelProviderFormSchema.parse(values)).toThrow();
  });

  it('多模型推理档位可各自独立', () => {
    const values = {
      ...emptyProviderFormValues('custom'),
      providerId: 'a',
      displayName: 'A',
      baseUrl: 'https://x',
      models: [modelWithReasoning('m1', 'high'), modelWithReasoning('m2', 'low')],
    };
    const parsed = modelProviderFormSchema.parse(values);
    const payload = toUpsertPayload(parsed);
    expect(payload.models[0]?.reasoningEfforts?.find((r) => r.level === 'high')?.sendValue).toBe(
      'high',
    );
    expect(payload.models[1]?.reasoningEfforts?.find((r) => r.level === 'high')?.sendValue).toBe(
      'low',
    );
  });
});
