import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDefaultDshVersionRunner } from '../../src/runtime/dsh-version.js';
import { writeCloudHostRuntimeDir } from './fixture.js';
import { DEFAULT_CLOUD_HOME_DOCKER_IMAGE } from '../../src/config.js';

describe('createDefaultDshVersionRunner', () => {
  it('经短生命周期容器读取 bin.js --version', async () => {
    const runtimeDir = mkdtempSync(join(tmpdir(), 'cloud-runtime-'));
    writeCloudHostRuntimeDir(runtimeDir);
    const calls: string[][] = [];
    const reported = await createDefaultDshVersionRunner({
      dockerImage: DEFAULT_CLOUD_HOME_DOCKER_IMAGE,
      runDocker: async (args) => {
        calls.push(args);
        return { code: 0, stdout: '0.2.2-rc.5\n', stderr: '' };
      },
    })(runtimeDir);
    try {
      expect(reported).toBe('0.2.2-rc.5');
      expect(calls.length).toBe(1);
      const args = calls[0]!;
      expect(args).toContain('run');
      expect(args).toContain('--rm');
      expect(args.some((a) => a.includes('readonly'))).toBe(true);
      expect(args).toContain('--version');
    } finally {
      rmSync(runtimeDir, { recursive: true, force: true });
    }
  });

  it('缺少 bin.js 时不调 Docker', async () => {
    const runtimeDir = mkdtempSync(join(tmpdir(), 'cloud-runtime-empty-'));
    mkdirSync(runtimeDir, { recursive: true });
    let called = false;
    const reported = await createDefaultDshVersionRunner({
      dockerImage: DEFAULT_CLOUD_HOME_DOCKER_IMAGE,
      runDocker: async () => {
        called = true;
        return { code: 0, stdout: '', stderr: '' };
      },
    })(runtimeDir);
    try {
      expect(reported).toBe(null);
      expect(called).toBe(false);
    } finally {
      rmSync(runtimeDir, { recursive: true, force: true });
    }
  });
});
