import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RuntimeInstallService } from '../../src/runtime/runtime-install.js';
import { writeCloudHostRuntimeDir } from './fixture.js';

describe('RuntimeInstallService', () => {
  it('版本目录已匹配时不再 npm install', async () => {
    const runtimeRoot = mkdtempSync(join(tmpdir(), 'cloud-install-'));
    const version = '1.2.3';
    const versionDir = join(runtimeRoot, version);
    writeCloudHostRuntimeDir(versionDir);
    const npmCalls: string[][] = [];
    const service = new RuntimeInstallService({
      runtimeRoot,
      dockerImage: 'dsh-enterprise-cloud-home:node24',
      runDocker: async (args) => {
        if (args[0] === 'image') return { code: 0, stdout: '', stderr: '' };
        if (args.includes('npm install')) {
          npmCalls.push(args);
          return { code: 0, stdout: '', stderr: '' };
        }
        return { code: 0, stdout: '', stderr: '' };
      },
      runDshVersion: async () => version,
    });
    await service.ensureInstalled(version);
    expect(npmCalls).toHaveLength(0);
  });

  it('镜像缺失时抛 runtime_image_missing', async () => {
    const runtimeRoot = mkdtempSync(join(tmpdir(), 'cloud-install-missing-'));
    mkdirSync(runtimeRoot, { recursive: true });
    const service = new RuntimeInstallService({
      runtimeRoot,
      dockerImage: 'missing:tag',
      runDocker: async () => ({ code: 1, stdout: '', stderr: 'No such image' }),
      runDshVersion: async () => null,
    });
    await expect(service.ensureInstalled('9.9.9')).rejects.toThrow('runtime_image_missing');
  });

  it('npm 非零退出时抛 runtime_install_failed', async () => {
    const runtimeRoot = mkdtempSync(join(tmpdir(), 'cloud-install-fail-'));
    mkdirSync(runtimeRoot, { recursive: true });
    const service = new RuntimeInstallService({
      runtimeRoot,
      dockerImage: 'img',
      runDocker: async (args) => {
        if (args[0] === 'image') return { code: 0, stdout: '', stderr: '' };
        return { code: 1, stdout: '', stderr: 'npm failed' };
      },
      runDshVersion: async () => null,
    });
    await expect(service.ensureInstalled('2.0.0')).rejects.toThrow('runtime_install_failed');
  });

  it('装完后版本不一致时抛 install_version_mismatch', async () => {
    const runtimeRoot = mkdtempSync(join(tmpdir(), 'cloud-install-mismatch-'));
    const version = '2.0.0';
    const service = new RuntimeInstallService({
      runtimeRoot,
      dockerImage: 'img',
      runDocker: async (args) => {
        if (args[0] === 'image') return { code: 0, stdout: '', stderr: '' };
        writeCloudHostRuntimeDir(join(runtimeRoot, version));
        return { code: 0, stdout: '', stderr: '' };
      },
      runDshVersion: async () => '1.0.0',
    });
    await expect(service.ensureInstalled(version)).rejects.toThrow('install_version_mismatch');
  });

  it('安装超时后仍等 runDocker 结束才放行下一次安装', async () => {
    const runtimeRoot = mkdtempSync(join(tmpdir(), 'cloud-install-serial-'));
    mkdirSync(runtimeRoot, { recursive: true });
    let releaseFirst: (() => void) | null = null;
    let npmRuns = 0;
    const service = new RuntimeInstallService({
      runtimeRoot,
      dockerImage: 'img',
      installTimeoutMs: 20,
      runDocker: async (args) => {
        if (args[0] === 'image') return { code: 0, stdout: '', stderr: '' };
        const shell = args[args.length - 1];
        if (typeof shell === 'string' && shell.includes('npm install')) {
          npmRuns += 1;
          const ver = shell.replace(/^npm install @deepseek-ai\/dsh@/, '').trim();
          writeCloudHostRuntimeDir(join(runtimeRoot, ver));
          if (npmRuns === 1) {
            await new Promise<void>((resolve) => {
              releaseFirst = resolve;
            });
          }
          return { code: 0, stdout: '', stderr: '' };
        }
        return { code: 0, stdout: '', stderr: '' };
      },
      runDshVersion: async (dir) => {
        const base = dir.split(/[/\\]/).pop() ?? '';
        return base === '1.0.0' || base === '1.0.1' ? base : null;
      },
    });
    const first = service.ensureInstalled('1.0.0');
    await new Promise((r) => setTimeout(r, 35));
    expect(npmRuns).toBe(1);
    const second = service.ensureInstalled('1.0.1');
    await new Promise((r) => setTimeout(r, 10));
    expect(npmRuns).toBe(1);
    releaseFirst!();
    await expect(first).rejects.toThrow('runtime_install_failed');
    await second;
    expect(npmRuns).toBe(2);
  });
});
