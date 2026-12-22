import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error 单测直连 extension-market 官方 CLI 探测（JS 无声明文件）
import { resolveDshCliPath } from '../../enterprise-plugins/extension-market/lib/market/dsh-cli.js';

describe('resolveDshCliPath', () => {
  it('假安装根保持官方相对布局时可命中 dsh.cmd', () => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-install-'));
    const exe = join(root, 'DeepSeek Harness.exe');
    writeFileSync(exe, '');
    mkdirSync(join(root, 'resources', 'runtime', 'cli', 'bin'), { recursive: true });
    writeFileSync(join(root, 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd'), '@echo off\n');
    expect(resolveDshCliPath(exe)).toBe(
      join(root, 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd'),
    );
  });
});
