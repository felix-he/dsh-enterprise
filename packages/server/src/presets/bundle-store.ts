/**
 * @file bundle 落盘存储
 * @desc tar 内容体 → DATA_DIR/bundles/<presetId>/<version>.tar；DB 存相对路径
 *   （bundles/<presetId>/<version>.tar），DATA_DIR 可配（默认仓库根 data/）。
 * @author felix-he
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../../../..', import.meta.url));

/**
 * DATA_DIR 解析（可配，默认仓库根 data/）；动态解析便于测试注入
 * @returns 绝对路径
 */
export function dataDir(): string {
  return resolve(process.env.DATA_DIR ?? join(repoRoot, 'data'));
}

export interface StoredBundle {
  sha256: string;
  size: number;
  relPath: string; // 相对 DATA_DIR，迁移友好
}

/** 相对 DATA_DIR 路径落库形态（恒定正斜杠，不随 OS 分隔符变化） */
export function dataRelPath(...segments: string[]): string {
  return posix.join(...segments);
}

/** 将库内相对路径解析为 DATA_DIR 下绝对路径（兼容历史反斜杠落库值） */
export function dataAbsPath(relPath: string): string {
  return join(dataDir(), relPath.replaceAll('\\', '/'));
}

/** 库内相对路径的文件名片段（先归一斜杠再 posix.basename，与部署 OS 无关） */
export function dataBaseName(relPath: string): string {
  return posix.basename(relPath.replaceAll('\\', '/'));
}

export function bundleAbsPath(relPath: string): string {
  return dataAbsPath(relPath);
}

/** 同步读取已落盘 bundle；文件不存在时返回 null（不落盘则不抛错） */
export function readBundleFileSync(relPath: string): Buffer | null {
  const abs = bundleAbsPath(relPath);
  if (!existsSync(abs)) return null;
  return readFileSync(abs);
}

/**
 * 落盘 preset bundle tar 并返回指纹
 * @param presetId preset 业务键
 * @param version 版本
 * @param data tar 字节
 * @returns sha256 / size / 相对 DATA_DIR 路径
 */
export async function storeBundle(
  presetId: string,
  version: string,
  data: Buffer,
): Promise<StoredBundle> {
  const relPath = dataRelPath('bundles', presetId, `${version}.tar`);
  const absPath = bundleAbsPath(relPath);
  await mkdir(dirname(absPath), { recursive: true });
  await writeFile(absPath, data);
  return {
    sha256: createHash('sha256').update(data).digest('hex'),
    size: data.length,
    relPath,
  };
}

/**
 * DB 插入失败时反向清理落盘文件（幂等三查：回滚残留）
 * @param relPath 相对 DATA_DIR 的落盘路径
 */
export async function removeBundle(relPath: string): Promise<void> {
  await unlink(bundleAbsPath(relPath)).catch(() => undefined);
}

/**
 * 清理专家删除事务返回的全部 tar
 * @param relPaths 由 DELETE RETURNING 收集的 bundlePath
 * @returns 清理失败的文件数
 */
export async function purgeBundles(relPaths: readonly string[]): Promise<number> {
  let failedCount = 0;
  for (const relPath of relPaths) {
    try {
      await unlink(bundleAbsPath(relPath));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') failedCount += 1;
    }
  }
  return failedCount;
}
