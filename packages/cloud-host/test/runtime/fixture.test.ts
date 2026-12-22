import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { writeCloudHostRuntimeDir } from './fixture.js';

const packageDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

describe('writeCloudHostRuntimeDir', () => {
  it.skipIf(process.platform !== 'win32')('拒绝盘符相对路径，不在包目录下建出名为 C 的目录', () => {
    expect(() => writeCloudHostRuntimeDir(join(packageDir, 'C:'))).toThrow(
      'runtime_fixture_outside_temp',
    );
    expect(existsSync(join(packageDir, 'C'))).toBe(false);
  });

  it('系统临时目录下写出 bin.js', () => {
    const runtimeDir = mkdtempSync(join(tmpdir(), 'cloud-runtime-fixture-'));
    try {
      writeCloudHostRuntimeDir(runtimeDir);
      expect(
        existsSync(join(runtimeDir, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')),
      ).toBe(true);
    } finally {
      rmSync(runtimeDir, { recursive: true, force: true });
    }
  });
});
