/**
 * @file 结构裁剪源配置
 * @desc 发行物是否含 agent-default-model 由这份源决定；构建器只原样写出 patches。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('trim-profile 源配置', () => {
  it('不含 agent-default-model', () => {
    const source = JSON.parse(
      readFileSync(join(import.meta.dirname, '../config/trim-profile.json'), 'utf8'),
    ) as { version: number; patches: { id: string }[] };
    expect(source.version).toBe(9);
    expect(source.patches.some((patch) => patch.id === 'agent-default-model')).toBe(false);
  });
});
