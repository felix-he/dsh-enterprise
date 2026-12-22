import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runtimeLockSha256 } from '../../src/runtime/preparation.js';
import { checkRuntimeBeforeStart } from '../../src/runtime/launch-gate.js';
import { writeCloudHostRuntimeDir } from './fixture.js';

const VERSION = '0.2.2-rc.5';

function fixtureGate(runDshVersion: (runtimeDir: string) => Promise<string | null>) {
  const dataDir = mkdtempSync(join(tmpdir(), 'cloud-gate-'));
  const runtimeDir = join(dataDir, 'runtime');
  mkdirSync(runtimeDir, { recursive: true });
  writeCloudHostRuntimeDir(join(runtimeDir, VERSION));
  const versionDir = join(runtimeDir, VERSION);
  const lockSha256 = runtimeLockSha256(versionDir)!;
  return {
    input: {
      runtimeDir: versionDir,
      approved: { desktopVersion: VERSION, verified: { imageId: 'test-image', lockSha256 } },
      runDshVersion,
    },
    runtimeDir: versionDir,
    lockSha256,
  };
}

describe('checkRuntimeBeforeStart', () => {
  it('无已批准记录时不通过', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'cloud-gate-'));
    const runtimeDir = join(dataDir, 'runtime');
    mkdirSync(runtimeDir, { recursive: true });
    writeCloudHostRuntimeDir(join(runtimeDir, VERSION));
    const result = await checkRuntimeBeforeStart({
      runtimeDir: join(runtimeDir, VERSION),
      approved: null,
      runDshVersion: async () => VERSION,
    });
    expect(result).toEqual({ ok: false, reason: 'no_approval' });
  });

  it('依赖树与已验收锁不一致时不通过', async () => {
    const { input, runtimeDir, lockSha256 } = fixtureGate(async () => VERSION);
    writeFileSync(join(runtimeDir, 'package-lock.json'), 'changed');
    expect(lockSha256).not.toBe(runtimeLockSha256(runtimeDir));
    const result = await checkRuntimeBeforeStart(input);
    expect(result).toEqual({ ok: false, reason: 'version_mismatch' });
  });

  it('dsh --version 与已批准版本不同时不通过', async () => {
    const { input } = fixtureGate(async () => '9.9.9');
    const result = await checkRuntimeBeforeStart(input);
    expect(result).toEqual({ ok: false, reason: 'version_mismatch' });
  });

  it('三道检查均通过', async () => {
    const { input } = fixtureGate(async () => VERSION);
    const result = await checkRuntimeBeforeStart(input);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.approved.desktopVersion).toBe(VERSION);
  });
});
