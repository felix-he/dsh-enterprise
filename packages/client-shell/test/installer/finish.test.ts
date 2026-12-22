import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PKG_LAUNCHER_ENTRY } from '../../src/installer/contract.js';
import { INSTALL_FINISH_COUNTDOWN_SEC, finishInstallSuccess } from '../../src/installer/finish.js';
import type { InstallResult } from '../../src/installer/orchestrate.js';

let tempDirs: string[] = [];
function tempLauncherDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'dsh-installer-finish-'));
  tempDirs.push(d);
  writeFileSync(join(d, PKG_LAUNCHER_ENTRY), 'stub');
  return d;
}

afterEach(() => {
  for (const d of tempDirs) rmSync(d, { recursive: true, force: true });
  tempDirs = [];
});

function stubResult(launcherDir: string): InstallResult {
  return {
    setupExitCode: 0,
    launcherDir,
    shellDir: join(launcherDir, '..', 'shell'),
    configPath: join(launcherDir, '..', 'shell', 'config.json'),
    anchorPath: join(launcherDir, '..', 'shell', 'bootstrap.json'),
    homeDir: join(launcherDir, '..', 'shell', 'home'),
  };
}

describe('finishInstallSuccess', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('倒计时 3 次 delay(1000) 后 spawn launcher 并 exit(0)', async () => {
    const launcherDir = tempLauncherDir();
    const delays: number[] = [];
    const spawned: { exe: string; cwd: string }[] = [];
    let exitCode: number | undefined;

    const pending = finishInstallSuccess(stubResult(launcherDir), {
      delay: async (ms) => {
        delays.push(ms);
      },
      spawnLauncher: (exe, cwd) => {
        spawned.push({ exe, cwd });
      },
      exit: (code) => {
        exitCode = code;
      },
    });

    await vi.runAllTimersAsync();
    await pending;
    expect(delays).toEqual([1000, 1000, 1000]);
    expect(delays).toHaveLength(INSTALL_FINISH_COUNTDOWN_SEC);
    expect(spawned).toEqual([
      {
        exe: join(launcherDir, PKG_LAUNCHER_ENTRY),
        cwd: launcherDir,
      },
    ]);
    expect(exitCode).toBe(0);
  });

  it('启动器文件不存在时不 spawn', async () => {
    const launcherDir = mkdtempSync(join(tmpdir(), 'dsh-installer-finish-empty-'));
    tempDirs.push(launcherDir);
    const spawned: unknown[] = [];
    let exitCode: number | undefined;

    const pending = finishInstallSuccess(stubResult(launcherDir), {
      delay: async () => undefined,
      spawnLauncher: () => {
        spawned.push(1);
      },
      exit: (code) => {
        exitCode = code;
      },
    });

    await vi.runAllTimersAsync();
    await pending;
    expect(spawned).toHaveLength(0);
    expect(exitCode).toBe(0);
  });
});
