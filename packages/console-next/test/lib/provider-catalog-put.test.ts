/**
 * @file 提供商目录表单规则单测
 * @author felix-he
 */
import { describe, expect, it } from 'vitest';

import {
  CATALOG_FORM_ERRORS,
  PROVIDER_PROTOCOLS,
  providerCatalogFormSchema,
} from '../../src/lib/provider-catalog-form';

const valid = {
  providerId: ' openai ',
  displayName: ' OpenAI ',
  endpoints: [
    { protocol: 'openai-completions' as const, baseUrl: ' https://api.openai.com/v1 ' },
    { protocol: 'openai-responses' as const, baseUrl: 'https://api.openai.com/v1' },
  ],
};

describe('PROVIDER_PROTOCOLS', () => {
  it('按存储值与显示名成对配置', () => {
    expect(PROVIDER_PROTOCOLS).toEqual([
      { value: 'openai-completions', label: 'OpenAI Chat Completions' },
      { value: 'openai-responses', label: 'OpenAI Responses' },
      { value: 'anthropic-messages', label: 'Anthropic Messages' },
    ]);
  });
});

describe('providerCatalogFormSchema', () => {
  it('裁剪空白并保留多组协议与地址', () => {
    expect(providerCatalogFormSchema.parse(valid)).toEqual({
      providerId: 'openai',
      displayName: 'OpenAI',
      endpoints: [
        { protocol: 'openai-completions', baseUrl: 'https://api.openai.com/v1' },
        { protocol: 'openai-responses', baseUrl: 'https://api.openai.com/v1' },
      ],
    });
  });

  it('同一协议与地址重复时拒绝', () => {
    const endpoint = {
      protocol: 'openai-completions' as const,
      baseUrl: 'https://api.openai.com/v1',
    };
    const result = providerCatalogFormSchema.safeParse({
      ...valid,
      endpoints: [endpoint, { ...endpoint }],
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(
        result.error.issues.some((issue) => issue.message === CATALOG_FORM_ERRORS.endpointDup),
      ).toBe(true);
    }
  });
});
