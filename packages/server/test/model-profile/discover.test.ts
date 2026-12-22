import { describe, expect, it } from 'vitest';
import {
  buildDiscoverRequest,
  discoverModelIds,
  parseModelListIds,
} from '../../src/model-profile/discover.js';

describe('parseModelListIds', () => {
  it('解析 data 数组 id', () => {
    expect(parseModelListIds({ data: [{ id: 'gpt-4o' }, { id: 'gpt-4o-mini' }] })).toEqual([
      'gpt-4o',
      'gpt-4o-mini',
    ]);
  });

  it('解析 models 数组 model 字段', () => {
    expect(parseModelListIds({ models: [{ model: 'claude-3' }] })).toEqual(['claude-3']);
  });

  it('解析 models 对象键', () => {
    expect(parseModelListIds({ models: { 'a-model': {}, 'b-model': {} } })).toEqual([
      'a-model',
      'b-model',
    ]);
  });

  it('无法解析返回 null', () => {
    expect(parseModelListIds({ foo: [] })).toBeNull();
  });
});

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

describe('discoverModelIds', () => {
  it('无密钥拒绝', async () => {
    const result = await discoverModelIds(
      { protocol: 'openai-completions', baseUrl: 'https://api.example.com/v1' },
      null,
    );
    expect(result).toEqual({ ok: false, error: 'API 密钥未保存' });
  });

  it('401 视为失败', async () => {
    const result = await discoverModelIds(
      { protocol: 'openai-completions', baseUrl: 'https://api.example.com/v1' },
      'sk-bad',
      async () => new Response('', { status: 401 }),
    );
    expect(result).toEqual({ ok: false, error: '获取模型列表失败' });
  });

  it('成功返回 id 列表', async () => {
    const result = await discoverModelIds(
      { protocol: 'openai-completions', baseUrl: 'https://api.example.com/v1' },
      'sk-ok',
      async () =>
        new Response(JSON.stringify({ data: [{ id: 'm1' }, { id: 'm2' }] }), { status: 200 }),
    );
    expect(result).toEqual({
      ok: true,
      models: [
        { id: 'm1', inputTypes: ['text'] },
        { id: 'm2', inputTypes: ['text'] },
      ],
    });
  });
});
