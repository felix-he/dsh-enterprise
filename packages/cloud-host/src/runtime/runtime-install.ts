/**
 * @file 云运行时按版本安装
 * @desc 在已有云 home 镜像内对 runtimeRoot/<版本> 执行 npm install；全局串行，可注入 runDocker 供单测。
 * @author felix-he
 */
import { mkdirSync } from 'node:fs';
import type { DockerRunner } from '../container/engine.js';
import { CLOUD_RUNTIME_CONTAINER_PATH } from '../container/docker-spec.js';
import { cloudHostRuntimePresent } from '../config.js';
import type { DshVersionRunner } from './dsh-version.js';
import { runtimeVersionHostDir } from './version-dir.js';

export const DEFAULT_RUNTIME_INSTALL_TIMEOUT_MS = 600_000;

export interface RuntimeInstallDeps {
  runtimeRoot: string;
  dockerImage: string;
  runDocker: DockerRunner;
  runDshVersion: DshVersionRunner;
  installTimeoutMs?: number;
}

/** 监督进程批准版本前调用的安装门面 */
export interface RuntimeInstallPort {
  ensureInstalled(desktopVersion: string, image?: string): Promise<void>;
  dockerImagePresent(image: string): Promise<boolean>;
}

/** 全局串行：同一时刻只跑一次 npm 安装 */
export class RuntimeInstallService implements RuntimeInstallPort {
  private installChain: Promise<void> = Promise.resolve();
  private readonly timeoutMs: number;

  constructor(private readonly deps: RuntimeInstallDeps) {
    this.timeoutMs = deps.installTimeoutMs ?? DEFAULT_RUNTIME_INSTALL_TIMEOUT_MS;
  }

  /** docker image inspect 非零视为镜像不存在 */
  async dockerImagePresent(image: string): Promise<boolean> {
    const result = await this.deps.runDocker(['image', 'inspect', image]);
    return result.code === 0;
  }

  /** 版本目录已存在且 dsh --version 去首尾空白后等于请求版本 */
  async reportsRequestedVersion(
    versionDir: string,
    desktopVersion: string,
    image?: string,
  ): Promise<boolean> {
    if (!cloudHostRuntimePresent(versionDir)) return false;
    const reported = await this.deps.runDshVersion(versionDir, image);
    const normalized = reported?.trim() ?? '';
    return normalized.length > 0 && normalized === desktopVersion.trim();
  }

  /**
   * 核对镜像、按需 npm install 并校验 --version。
   * @throws runtime_image_missing | runtime_install_failed | install_version_mismatch
   */
  async ensureInstalled(desktopVersion: string, image = this.deps.dockerImage): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.installChain = this.installChain
        .then(() => this.ensureInstalledUnlocked(desktopVersion, image))
        .then(resolve, reject);
    });
  }

  private async ensureInstalledUnlocked(desktopVersion: string, image: string): Promise<void> {
    const version = desktopVersion.trim();
    const versionDir = runtimeVersionHostDir(this.deps.runtimeRoot, version);
    if (!versionDir) throw new Error('invalid_version');
    if (!(await this.dockerImagePresent(image))) {
      throw new Error('runtime_image_missing');
    }
    if (await this.reportsRequestedVersion(versionDir, version, image)) return;

    mkdirSync(versionDir, { recursive: true });
    const installResult = await this.runNpmInstall(versionDir, version, image);
    if (installResult !== 'ok') {
      throw new Error(installResult);
    }
    if (!(await this.reportsRequestedVersion(versionDir, version, image))) {
      throw new Error('install_version_mismatch');
    }
  }

  private async runNpmInstall(
    versionDir: string,
    version: string,
    image: string,
  ): Promise<'ok' | 'runtime_install_failed'> {
    const quotedVersion = version.replace(/'/g, `'\\''`);
    const shell = `npm install @deepseek-ai/dsh@${quotedVersion}`;
    const args = [
      'run',
      '--rm',
      '-v',
      `${versionDir}:${CLOUD_RUNTIME_CONTAINER_PATH}`,
      '-w',
      CLOUD_RUNTIME_CONTAINER_PATH,
      image,
      'sh',
      '-c',
      shell,
    ];
    const dockerDone = this.deps.runDocker(args);
    const raced = await Promise.race([
      new Promise<'timeout'>((resolve) => {
        setTimeout(() => resolve('timeout'), this.timeoutMs);
      }),
      dockerDone
        .then((result) => (result.code === 0 ? ('ok' as const) : ('failed' as const)))
        .catch(() => 'failed' as const),
    ]);
    await dockerDone.catch(() => ({ code: 1, stdout: '', stderr: '' }));
    if (raced === 'timeout' || raced === 'failed') {
      return 'runtime_install_failed';
    }
    return 'ok';
  }
}
