/**
 * @file 云端运行时自动准备测试
 * @desc 覆盖发布同步、验收结果、版本产物变化与失败重试。
 * @author Codex
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RuntimePreparationService } from '../../src/runtime/preparation.js';

const IMAGE_ID = 'sha256:' + '1'.repeat(64);
const ARTIFACT_SHA = 'a'.repeat(64);
const VERSION = '0.3.0-rc.3';
const directories: string[] = [];

function fixture(
  probe: (runtimeDir: string, imageId: string, artifactSha256: string) => Promise<void>,
) {
  const dataDir = mkdtempSync(join(tmpdir(), 'cloud-runtime-preparation-'));
  directories.push(dataDir);
  const runtimeRoot = join(dataDir, 'runtime');
  const install = {
    ensureInstalled: vi.fn(async (version: string) => {
      const packageDir = join(runtimeRoot, version);
      mkdirSync(join(packageDir, 'node_modules', '@deepseek-ai', 'dsh', 'lib'), {
        recursive: true,
      });
      writeFileSync(
        join(packageDir, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js'),
        'runtime',
      );
      writeFileSync(join(packageDir, 'package-lock.json'), JSON.stringify({ version }));
    }),
    dockerImagePresent: async () => true,
  };
  const service = new RuntimePreparationService({
    dataDir,
    runtimeRoot,
    dockerImage: 'cloud-home:test',
    runDocker: async () => ({ code: 0, stdout: IMAGE_ID, stderr: '' }),
    install,
    listReleases: async () => ({ versions: [VERSION], artifactSha256: ARTIFACT_SHA }),
    probe,
  });
  return { dataDir, runtimeRoot, install, service };
}

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

describe('RuntimePreparationService', () => {
  it('从已发布版本自动安装并验收容器 Web', async () => {
    const probe = vi.fn(async () => undefined);
    const { service, runtimeRoot, install } = fixture(probe);
    expect(service.status(VERSION, ARTIFACT_SHA)).toEqual({ status: 'pending' });
    await service.reconcile();
    expect(install.ensureInstalled).toHaveBeenCalledWith(VERSION, IMAGE_ID);
    expect(probe).toHaveBeenCalledWith(join(runtimeRoot, VERSION), IMAGE_ID, ARTIFACT_SHA);
    expect(service.status(VERSION, ARTIFACT_SHA)).toEqual({ status: 'ready' });
    expect(await service.verified(VERSION, ARTIFACT_SHA)).toEqual({
      imageId: IMAGE_ID,
      lockSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
  });

  it('Web 验收失败时保留失败步骤并拒绝批准', async () => {
    const { service, dataDir } = fixture(async () => {
      throw new Error('probe_web_failed');
    });
    await service.reconcile();
    expect(service.status(VERSION, ARTIFACT_SHA)).toEqual({
      status: 'failed',
      error: 'probe_web_failed',
    });
    await expect(service.verified(VERSION, ARTIFACT_SHA)).resolves.toBeNull();
    expect(
      readFileSync(join(dataDir, 'runtime-preparations', VERSION + '.json'), 'utf8'),
    ).not.toContain('Error');
  });

  it('企业装配包变更后要求重新验收，失败版本可以重试', async () => {
    let probeFails = true;
    const { service } = fixture(async () => {
      if (probeFails) throw new Error('probe_web_failed');
    });
    await service.reconcile();
    expect(service.status(VERSION, 'b'.repeat(64))).toEqual({ status: 'pending' });
    expect(service.status(VERSION, ARTIFACT_SHA)).toEqual({
      status: 'failed',
      error: 'probe_web_failed',
    });
    service.retry(VERSION);
    probeFails = false;
    await service.reconcile();
    expect(service.status(VERSION, ARTIFACT_SHA)).toEqual({ status: 'ready' });
  });
});
