// vendored 文件字节等同守卫：extension-pack.js（共享扩展打包器）与 define-tool.js
// （工具定义 DSL 复刻）以整文件逐字节拷贝方式 vendor 进插件 lib/——桌面运行时无法解析
// 仓库依赖，拷贝没有自动同步机制，本测试是唯一防漂移手段：源演进后未同步拷贝即失败。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const testDir = dirname(fileURLToPath(import.meta.url));

// 两对守卫：vendored 拷贝 ≡ 源（字节级）
const GUARDS = [
  { file: 'extension-pack.js', vendored: '../lib/extension-pack.js', source: '../../../shared/src/extension-pack.js' },
  { file: 'define-tool.js', vendored: '../lib/define-tool.js', source: '../../enterprise-publish/lib/define-tool.js' },
];

describe('vendored 拷贝字节等同守卫', () => {
  for (const { file, vendored, source } of GUARDS) {
    it(`${file} 与源逐字节一致`, () => {
      const vendoredBytes = readFileSync(join(testDir, vendored));
      const sourceBytes = readFileSync(join(testDir, source));
      expect(vendoredBytes.equals(sourceBytes), `vendored 拷贝与源漂移，请重新同步拷贝：${file}`).toBe(true);
    });
  }
});
