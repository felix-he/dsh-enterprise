// uuidv7 单元测试：格式、版本/变体位、同毫秒单调
import { describe, expect, it } from 'vitest';
import { uuidv7 } from '../../src/util/id.js';

describe('uuidv7', () => {
  it('符合 UUID 字符串格式', () => {
    const id = uuidv7();
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });

  it('版本位 = 7、变体位 = 10x', () => {
    const id = uuidv7();
    expect(id[14]).toBe('7');
    expect(['8', '9', 'a', 'b']).toContain(id[19]);
  });

  it('同毫秒内单调递增', () => {
    const ids = Array.from({ length: 1000 }, () => uuidv7());
    for (let i = 1; i < ids.length; i++) {
      expect(ids[i]! > ids[i - 1]!).toBe(true);
    }
  });

  it('前 48bit 为毫秒时间戳（与 Date.now 对齐）', () => {
    const before = Date.now();
    const id = uuidv7();
    const after = Date.now();
    const ts = parseInt(id.replace(/-/g, '').slice(0, 12), 16);
    expect(ts).toBeGreaterThanOrEqual(before);
    expect(ts).toBeLessThanOrEqual(after);
  });
});
