/**
 * @file 云运行时 dsh --version 探测
 * @desc 经短生命周期 Linux 容器执行 node .../bin.js --version；超时或非零退出视为失败。
 * @author felix-he
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { CLOUD_RUNTIME_CONTAINER_PATH, CLOUD_RUNTIME_DSH_BIN } from '../container/docker-spec.js';
import type { DockerRunner } from '../container/engine.js';

export const DEFAULT_DSH_VERSION_TIMEOUT_MS = 15_000;

export type DshVersionRunner = (runtimeDir: string, image?: string) => Promise<string | null>;

/** 返回运行时目录下 dsh bin.js 的宿主路径 */
export function dshBinJsHostPath(runtimeDir: string): string {
  return join(runtimeDir, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js');
}

/**
 * 默认实现：docker run --rm 只读挂载运行时目录，在镜像内 node bin.js --version。
 */
export function createDefaultDshVersionRunner(deps: {
  dockerImage: string;
  runDocker: DockerRunner;
  timeoutMs?: number;
}): DshVersionRunner {
  const timeoutMs = deps.timeoutMs ?? DEFAULT_DSH_VERSION_TIMEOUT_MS;
  return (runtimeDir, image = deps.dockerImage) =>
    new Promise((resolve) => {
      const hostBin = dshBinJsHostPath(runtimeDir);
      if (!existsSync(hostBin)) {
        resolve(null);
        return;
      }
      const args = [
        'run',
        '--rm',
        '--mount',
        `type=bind,source=${runtimeDir},target=${CLOUD_RUNTIME_CONTAINER_PATH},readonly`,
        image,
        'node',
        CLOUD_RUNTIME_DSH_BIN,
        '--version',
      ];
      const timer = setTimeout(() => resolve(null), timeoutMs);
      deps
        .runDocker(args)
        .then((result) => {
          clearTimeout(timer);
          if (result.code !== 0) {
            resolve(null);
            return;
          }
          const text = result.stdout.trim();
          resolve(text.length > 0 ? text : null);
        })
        .catch(() => {
          clearTimeout(timer);
          resolve(null);
        });
    });
}
