import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  PKG_BOOTSTRAP_FILE,
  PKG_OFFICIAL_DIR,
  PKG_PAYLOAD_DIR,
  resolveOfficialSetupPath,
  resolvePayloadDir,
} from '../../src/installer/contract.js';

let dirs: string[] = [];
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'dsh-installer-layout-'));
  dirs.push(d);
  return d;
}
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs = [];
});

describe('企业包 payload 布局寻址', () => {
  it('resolvePayloadDir：installRoot 下存在 payload/bootstrap.json', () => {
    const root = tempDir();
    const payload = join(root, PKG_PAYLOAD_DIR);
    mkdirSync(payload, { recursive: true });
    writeFileSync(join(payload, PKG_BOOTSTRAP_FILE), '{}');
    expect(resolvePayloadDir(root)).toBe(payload);
  });

  it('缺少 bootstrap → fail-fast', () => {
    const root = tempDir();
    mkdirSync(join(root, PKG_PAYLOAD_DIR), { recursive: true });
    expect(() => resolvePayloadDir(root)).toThrow(/布局无效/);
  });

  it('resolveOfficialSetupPath：official/<officialSetupFile>', () => {
    const payload = tempDir();
    const officialName = 'deepseek-harness-0.2.1-win-x64.exe';
    const officialDir = join(payload, PKG_OFFICIAL_DIR);
    mkdirSync(officialDir, { recursive: true });
    const officialAbs = join(officialDir, officialName);
    writeFileSync(officialAbs, 'stub');
    const resolved = resolveOfficialSetupPath(payload, {
      serverUrl: 'http://example.com',
      desktopVersion: '0.2.1',
      officialSetupFile: officialName,
    });
    expect(resolved).toBe(officialAbs);
    expect(existsSync(resolved)).toBe(true);
  });
});
