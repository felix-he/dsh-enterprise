/**
 * @file 扩展条目 tar 落盘存储
 * @desc tar 内容体 → DATA_DIR/extensions/<extensionId>/<version>.tar；DB 存相对路径，治理删除后按登记路径清理。
 *   模式对齐 presets/bundle-store.ts；DATA_DIR 解析复用 bundle-store（勿复制实现）。
 *   落盘编址按 extensionId（npm scoped 包名含 / 不可作路径段，不拆目录层级）；
 *   tar 为不透明字节流（内容红线扫描后置于插件审核发布流，本层只管字节存取与 sha256 指纹）。
 * @author felix-he
 */
import { createHash } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { dataDir } from '../presets/bundle-store.js';

// re-export：extensions 域统一取用同一 DATA_DIR 解析（可配，默认仓库根 data/）
export { dataDir };

export interface StoredExtensionBundle {
  sha256: string;
  size: number;
  relPath: string; // 相对 DATA_DIR，迁移友好
}

export function extensionBundleAbsPath(relPath: string): string {
  return join(dataDir(), relPath);
}

/**
 * 落盘扩展 tar 并返回指纹
 * @param extensionId 扩展条目 ID
 * @param version 版本（插件 semver / 技能序号）
 * @param data tar 字节
 * @returns sha256 / size / 相对 DATA_DIR 路径
 */
export async function storeExtensionBundle(
  extensionId: string,
  version: string,
  data: Buffer,
): Promise<StoredExtensionBundle> {
  const relPath = join('extensions', extensionId, `${version}.tar`);
  const absPath = extensionBundleAbsPath(relPath);
  await mkdir(dirname(absPath), { recursive: true });
  await writeFile(absPath, data);
  return {
    sha256: createHash('sha256').update(data).digest('hex'),
    size: data.length,
    relPath,
  };
}

/**
 * DB 插入失败时反向清理落盘文件（幂等三查：回滚残留；与 removeBundle 同构）
 * @param relPath 相对 DATA_DIR 的落盘路径
 */
export async function removeExtensionBundle(relPath: string): Promise<void> {
  await unlink(extensionBundleAbsPath(relPath)).catch(() => undefined);
}

/**
 * 永久删除扩展条目后清理版本 tar
 * @param relPaths 由删除事务 RETURNING 收集的 bundlePath
 * @returns 清理失败的文件数，已不存在的文件不计失败
 */
export async function purgeExtensionBundles(relPaths: readonly string[]): Promise<number> {
  let failedCount = 0;
  for (const relPath of relPaths) {
    try {
      await unlink(extensionBundleAbsPath(relPath));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') failedCount += 1;
    }
  }
  return failedCount;
}
