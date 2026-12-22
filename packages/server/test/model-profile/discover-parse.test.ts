import { describe, expect, it } from 'vitest';

import { parseModelList } from '../../src/model-profile/discover-parse.js';

describe('parseModelList', () => {
  it('解析 OpenAI data 数组', () => {
    expect(
      parseModelList({
        data: [
          { id: 'gpt-4o', context_length: 128000, max_output_tokens: 4096 },
          { id: 'gpt-4o-mini' },
        ],
      }),
    ).toEqual([
      {
        id: 'gpt-4o',
        inputTypes: ['text'],
        contextWindow: 128000,
        maxOutput: 4096,
      },
      { id: 'gpt-4o-mini', inputTypes: ['text'] },
    ]);
  });

  it('解析 supported_levels 含 max', () => {
    const list = parseModelList({
      data: [{ id: 'm', effort: { supported_levels: ['low', 'medium', 'high', 'max'] } }],
    });
    const levels = list?.[0]?.reasoningEfforts?.map((r) => r.level);
    expect(levels).toEqual(['off', 'low', 'medium', 'high', 'max']);
  });

  it('解析火山方舟 models 列表字段', () => {
    expect(
      parseModelList({
        object: 'list',
        data: [
          {
            id: 'doubao-seed-2-0-pro',
            name: 'Doubao-Seed-2.0-pro',
            context_window: 1048576,
            max_output_tokens: 262144,
            modalities: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
            effort: { supported_levels: ['low', 'medium', 'high'], default_level: 'medium' },
          },
        ],
      }),
    ).toEqual([
      {
        id: 'doubao-seed-2-0-pro',
        displayName: 'Doubao-Seed-2.0-pro',
        contextWindow: 1048576,
        maxOutput: 262144,
        inputTypes: ['text', 'image'],
        reasoningEfforts: [
          { level: 'off', sendValue: '' },
          { level: 'low', sendValue: 'low' },
          { level: 'medium', sendValue: 'medium' },
          { level: 'high', sendValue: 'high' },
        ],
      },
    ]);
  });
});
