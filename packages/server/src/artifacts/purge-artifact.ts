/**
 * @file 装配包落盘清理
 * @desc 在 DB 行已删后清除解压目录与 tar；失败不回滚 DB，返回 warning 供调用方透出。
 * @author felix-he
 */
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { dataDir } from '../presets/bundle-store.js';

/**
 * 删除装配包落盘产物（相对 DATA_DIR 的 bundlePath）
 * @param bundlePath 登记行 bundlePath
 * @returns 清理失败时的运维提示
 */
export async function purgeArtifactOnDisk(bundlePath: string): Promise<{ warning?: string }> {
  const base = dataDir();
  const storeDir = join(base, bundlePath.replace(/\.tar$/, ''));
  const tarPath = join(base, bundlePath);
  try {
    await rm(storeDir, { recursive: true, force: true });
    await rm(tarPath, { force: true });
    return {};
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      warning:
        `登记已删除，但落盘文件清理失败（${message}），` +
        `请手动清理 DATA_DIR/${storeDir.replaceAll('\\', '/')} 与 DATA_DIR/${bundlePath}`,
    };
  }
}
