/**
 * @file 运行时安装注入
 * @desc 单测用 RuntimeInstallPort，避免真实调用 Docker。
 * @author felix-he
 */
import type { RuntimeInstallPort } from '../../src/runtime/runtime-install.js';
import { runtimeLockSha256, type RuntimePreparationPort } from '../../src/runtime/preparation.js';
import { writeCloudHostRuntimeDir } from './fixture.js';
import { join } from 'node:path';

export const unpreparedRuntime: RuntimePreparationPort = {
  status: () => ({ status: 'pending' }),
  retry: () => undefined,
  verified: async () => null,
};

export function preparedRuntime(
  runtimeRoot: string,
  onPrepare?: (version: string) => void,
): RuntimePreparationPort {
  return {
    ...unpreparedRuntime,
    status: () => ({ status: 'ready' }),
    async verified(version) {
      onPrepare?.(version);
      const runtimeDir = join(runtimeRoot, version);
      writeCloudHostRuntimeDir(runtimeDir);
      return { imageId: 'test-image', lockSha256: runtimeLockSha256(runtimeDir)! };
    },
  };
}

export function createMockRuntimeInstall(options: {
  runtimeRoot: string;
  imagePresent?: boolean;
  ensureThrows?: string;
  onEnsure?: (version: string) => void;
}): RuntimeInstallPort & { installCalls: string[] } {
  const installCalls: string[] = [];
  return {
    installCalls,
    async dockerImagePresent() {
      return options.imagePresent !== false;
    },
    async ensureInstalled(version) {
      installCalls.push(version);
      if (options.imagePresent === false) {
        throw new Error('runtime_image_missing');
      }
      if (options.ensureThrows) {
        throw new Error(options.ensureThrows);
      }
      options.onEnsure?.(version);
      writeCloudHostRuntimeDir(join(options.runtimeRoot, version));
    },
  };
}
