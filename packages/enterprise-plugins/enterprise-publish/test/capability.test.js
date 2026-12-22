/**
 * @file capability.json 与工具源文对齐
 * @desc 断言 capability.json 中的 tool.name 均出现在 lib/index.js，且仅 preset_submit。
 * @author felix-he
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const capability = JSON.parse(readFileSync(join(root, 'capability.json'), 'utf8'));
const indexSrc = readFileSync(join(root, 'lib', 'index.js'), 'utf8');

describe('capability.json', () => {
  it('每个 tool.name 出现在 lib/index.js 且仅有 preset_submit', () => {
    const names = capability.tools.map((t) => t.name);
    expect(names).toEqual(['preset_submit']);
    for (const name of names) {
      expect(indexSrc).toContain(name);
    }
  });
});
