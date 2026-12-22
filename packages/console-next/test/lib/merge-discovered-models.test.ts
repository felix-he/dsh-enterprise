/**
 * @file 探测并入模型表单单测
 * @author felix-he
 */
import { describe, expect, it } from 'vitest';

import { defaultModelRow } from '../../src/lib/model-provider-form';
import {
  discoveredModelToFormRow,
  mergeSelectedDiscoveredModels,
} from '../../src/lib/merge-discovered-models';

describe('discoveredModelToFormRow', () => {
  it('映射上下文、输出、输入类型与推理等级', () => {
    const row = discoveredModelToFormRow({
      id: 'm1',
      displayName: 'Model One',
      contextWindow: 128000,
      maxOutput: 4096,
      inputTypes: ['text', 'image'],
      reasoningEfforts: [{ level: 'off' }, { level: 'high', sendValue: 'high' }],
    });
    expect(row.id).toBe('m1');
    expect(row.displayName).toBe('Model One');
    expect(row.contextWindow).toBe('128000');
    expect(row.maxOutput).toBe('4096');
    expect(row.inputText).toBe(true);
    expect(row.inputImage).toBe(true);
    expect(row.reasoningEnabled).toBe(true);
    expect(row.reasoningEfforts.some((r) => r.level === 'high')).toBe(true);
  });
});

describe('mergeSelectedDiscoveredModels', () => {
  it('新行带入完整探测字段', () => {
    const merged = mergeSelectedDiscoveredModels(
      [],
      [
        {
          id: 'new',
          contextWindow: 1000,
          maxOutput: 200,
          inputTypes: ['text'],
        },
      ],
    );
    expect(merged).toHaveLength(1);
    expect(merged[0]?.contextWindow).toBe('1000');
    expect(merged[0]?.maxOutput).toBe('200');
  });

  it('并入时丢弃无 id 占位行', () => {
    const merged = mergeSelectedDiscoveredModels(
      [{ ...defaultModelRow() }],
      [
        { id: 'a', inputTypes: ['text'] },
        { id: 'b', inputTypes: ['text'] },
      ],
    );
    expect(merged.map((r) => r.id)).toEqual(['a', 'b']);
  });

  it('已存在 id 补全空显示名与规格', () => {
    const existing = [{ ...defaultModelRow(), id: 'm1', displayName: '' }];
    const merged = mergeSelectedDiscoveredModels(existing, [
      {
        id: 'm1',
        displayName: 'Label',
        contextWindow: 8192,
        inputTypes: ['text'],
      },
    ]);
    expect(merged[0]?.displayName).toBe('Label');
    expect(merged[0]?.contextWindow).toBe('8192');
  });
});
