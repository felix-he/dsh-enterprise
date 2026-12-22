/**
 * @file 模型列表探测单测
 * @author felix-he
 */
import { describe, expect, it, vi } from 'vitest';

import {
  buildDiscoverRequest,
  canStartDiscover,
  DISCOVER_ERRORS,
  DISCOVER_FORM_ERRORS,
  resolveDiscoverModelIds,
} from '../../src/lib/model-discover';

describe('buildDiscoverRequest', () => {
  it('openai 系使用 Bearer 与 /models', () => {
    const req = buildDiscoverRequest('openai-completions', 'https://api.example.com/v1', 'sk');
    expect(req.url).toBe('https://api.example.com/v1/models');
    expect(req.headers.Authorization).toBe('Bearer sk');
  });

  it('anthropic 使用 x-api-key', () => {
    const req = buildDiscoverRequest('anthropic-messages', 'https://api.anthropic.com', 'ant-key');
    expect(req.url).toBe('https://api.anthropic.com/v1/models');
    expect(req.headers['x-api-key']).toBe('ant-key');
  });
});

describe('canStartDiscover', () => {
  const base = {
    protocol: 'openai-completions',
    baseUrl: 'https://api.example.com/v1',
    apiKey: '',
  };

  it('新增未填密钥拒绝', () => {
    expect(canStartDiscover({ ...base, creating: true, apiKeySaved: false, apiKey: '' })).toEqual({
      ok: false,
      error: DISCOVER_FORM_ERRORS.needApiKey,
    });
  });

  it('新增有密钥走 server-key', () => {
    expect(
      canStartDiscover({ ...base, creating: true, apiKeySaved: false, apiKey: 'k' }),
    ).toMatchObject({ ok: true, mode: 'server-key' });
  });

  it('编辑留空且已保存走 server', () => {
    expect(
      canStartDiscover({
        ...base,
        creating: false,
        providerId: 'gw',
        apiKeySaved: true,
        apiKey: '',
      }),
    ).toMatchObject({ ok: true, mode: 'server', providerId: 'gw' });
  });
});

describe('resolveDiscoverModelIds', () => {
  it('填密钥走 discoverWithKey 并返回 models', async () => {
    const plan = canStartDiscover({
      creating: true,
      apiKeySaved: false,
      protocol: 'openai-completions',
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'k',
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;

    const sample = [{ id: 'm1', inputTypes: ['text'] as const }];
    const withKey = vi.fn(async () => ({ models: sample }));
    const result = await resolveDiscoverModelIds(plan, { discoverWithKey: withKey });
    expect(result).toEqual({ ok: true, models: sample });
  });

  it('留空编辑走 discoverOnServer', async () => {
    const plan = canStartDiscover({
      creating: false,
      providerId: 'gw',
      apiKeySaved: true,
      protocol: 'openai-completions',
      baseUrl: 'https://api.example.com/v1',
      apiKey: '',
    });
    if (!plan.ok) throw new Error('expected plan');

    const server = vi.fn(async () => ({
      models: [{ id: 'srv-1', inputTypes: ['text'] as const, contextWindow: 100 }],
    }));
    const result = await resolveDiscoverModelIds(plan, { discoverOnServer: server });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.models[0]?.contextWindow).toBe(100);
    }
  });
});
