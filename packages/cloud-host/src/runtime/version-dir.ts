/**
 * @file 云运行时版本目录
 * @desc 已批准桌面版本对应宿主机上的单一路径段子目录；非法版本返回 null，禁止目录穿越。
 * @author felix-he
 */
import { resolve } from 'node:path';

/**
 * 判断版本能否安全用于运行时目录名和精确 npm 安装参数。
 * @param version 桌面发布记录中的版本号
 * @returns 是否符合项目接受的 semver 形式
 */
export function isSafeDesktopVersionSegment(version: string): boolean {
  return /^[0-9]+[.][0-9]+[.][0-9]+(?:-[0-9A-Za-z-]+(?:[.][0-9A-Za-z-]+)*)?$/.test(version);
}

/**
 * 解析某桌面版本在运行时根下的宿主机目录。
 * @param runtimeRoot 运行时目录根路径
 * @param desktopVersion 桌面版本号
 * @returns 版本目录；版本非法时返回 null
 */
export function runtimeVersionHostDir(runtimeRoot: string, desktopVersion: string): string | null {
  if (!isSafeDesktopVersionSegment(desktopVersion)) return null;
  return resolve(runtimeRoot, desktopVersion);
}
