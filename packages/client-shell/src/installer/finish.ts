/**
 * @file 包装安装器成功收尾
 * @desc 安装四步完成后：控制台倒计时 → detached 启动已部署的企业启动器 → exit(0)。
 *   依赖可注入（delay/spawn/exit）供单测，默认走真实子进程与 process.exit。
 * @author felix-he
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { PKG_LAUNCHER_ENTRY } from './contract.js';
import type { InstallResult } from './orchestrate.js';

export const INSTALL_FINISH_COUNTDOWN_SEC = 3;

export interface InstallFinishDeps {
  delay: (ms: number) => Promise<void>;
  spawnLauncher: (exe: string, cwd: string) => void;
  exit: (code: number) => void;
}

const defaultDelay = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

function defaultSpawnLauncher(exe: string, cwd: string): void {
  const child = spawn(exe, [], { cwd, detached: true, stdio: 'ignore', windowsHide: false });
  child.unref();
}

const defaultExit = (code: number): void => {
  process.exit(code);
};

const defaultDeps: InstallFinishDeps = {
  delay: defaultDelay,
  spawnLauncher: defaultSpawnLauncher,
  exit: defaultExit,
};

/**
 * 安装成功收尾：倒计时后启动 launcher.exe 并退出安装进程
 * @param result runEnterpriseInstall 产物
 * @param deps 可注入依赖（单测）
 */
export async function finishInstallSuccess(
  result: InstallResult,
  deps: InstallFinishDeps = defaultDeps,
): Promise<void> {
  const launcherExe = join(result.launcherDir, PKG_LAUNCHER_ENTRY);
  console.log(`${INSTALL_FINISH_COUNTDOWN_SEC} 秒后将启动企业启动器并退出安装程序…`);
  for (let remain = INSTALL_FINISH_COUNTDOWN_SEC; remain >= 1; remain--) {
    console.log(`  ${remain}…`);
    await deps.delay(1000);
  }
  if (existsSync(launcherExe)) {
    deps.spawnLauncher(launcherExe, result.launcherDir);
    console.log('已启动企业启动器。');
  } else {
    console.warn(`未找到启动器：${launcherExe}，已跳过自动启动。`);
  }
  deps.exit(0);
}
