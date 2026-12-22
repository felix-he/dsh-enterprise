/**
 * @file 已保存提供商契约单测
 * @author felix-he
 */
import { describe, expect, it, vi } from 'vitest';

import { assertNoPlaintextInAdminView } from '../../src/lib/deepseek-api-key-form';

describe('model-providers admin contract', () => {
  it('list 响应仅含 apiKeySaved，无明文', async () => {
    const fixture = {
      providers: [
        {
          kind: 'catalog' as const,
          providerId: 'openai',
          displayName: 'OpenAI',
          protocol: 'openai-completions' as const,
          baseUrl: 'https://api.example.com/v1',
          apiKeyEnv: 'OPENAI_API_KEY',
          apiKeySaved: true,
          models: [{ id: 'gpt-4', inputTypes: ['text'] as const }],
        },
      ],
    };
    expect(() => assertNoPlaintextInAdminView(fixture)).not.toThrow();
  });

  it('PUT 路径含 providerId', async () => {
    const { updateModelProvider } = await import('../../src/contracts/model-providers');
    const apiSpy = vi.spyOn(await import('../../src/api'), 'api').mockResolvedValue({});
    await updateModelProvider('my-gw', {
      kind: 'custom',
      providerId: 'my-gw',
      displayName: 'GW',
      protocol: 'openai-completions',
      baseUrl: 'https://x',
      models: [{ id: 'm1', inputTypes: ['text'] }],
    });
    expect(apiSpy).toHaveBeenCalledWith(
      '/api/admin/model-providers/my-gw',
      expect.objectContaining({
        method: 'PUT',
      }),
    );
    apiSpy.mockRestore();
  });

  it('DELETE 路径', async () => {
    const { deleteModelProvider } = await import('../../src/contracts/model-providers');
    const apiSpy = vi.spyOn(await import('../../src/api'), 'api').mockResolvedValue({ ok: true });
    await deleteModelProvider('my-gw');
    expect(apiSpy).toHaveBeenCalledWith('/api/admin/model-providers/my-gw', {
      method: 'DELETE',
    });
    apiSpy.mockRestore();
  });

  it('discover-models 带表单密钥 POST', async () => {
    const { discoverModelProvidersWithKey } = await import('../../src/contracts/model-providers');
    const apiSpy = vi
      .spyOn(await import('../../src/api'), 'api')
      .mockResolvedValue({ models: [{ id: 'm1', inputTypes: ['text'] }] });
    await discoverModelProvidersWithKey({
      protocol: 'openai-completions',
      baseUrl: 'https://ark.cn-beijing.volces.com/api/coding/v3',
      apiKey: 'ephemeral-key',
    });
    expect(apiSpy).toHaveBeenCalledWith(
      '/api/admin/model-providers/discover-models',
      expect.objectContaining({
        method: 'POST',
        body: {
          protocol: 'openai-completions',
          baseUrl: 'https://ark.cn-beijing.volces.com/api/coding/v3',
          apiKey: 'ephemeral-key',
        },
      }),
    );
    apiSpy.mockRestore();
  });

  it('discover-models POST 体不含密钥', async () => {
    const { discoverModelProviders } = await import('../../src/contracts/model-providers');
    const apiSpy = vi
      .spyOn(await import('../../src/api'), 'api')
      .mockResolvedValue({ models: [{ id: 'm1', inputTypes: ['text'] }] });
    await discoverModelProviders('my-gw', {
      protocol: 'openai-completions',
      baseUrl: 'https://api.example.com/v1',
    });
    expect(apiSpy).toHaveBeenCalledWith(
      '/api/admin/model-providers/my-gw/discover-models',
      expect.objectContaining({
        method: 'POST',
        body: { protocol: 'openai-completions', baseUrl: 'https://api.example.com/v1' },
      }),
    );
    apiSpy.mockRestore();
  });
});
