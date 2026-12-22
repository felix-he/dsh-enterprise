/**
 * @file 桌面装载身份
 * @desc 企业套件插件装入 home 时身份以 package.json 的 name 为准：@local/<目录名>。
 *   注册表、依赖键、junction 与 client load id 均使用该名，装入不改写。已发布专家
 *   的桌面装载名由 preset 物化读包内 name 决定，不由本模块推导。
 * @author felix-he
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * 目录名对应的桌面装载名
 * @param dirName presets 下的目录名
 * @returns @local/<目录名>
 */
export function desktopPackageName(dirName: string): string {
  return `@local/${dirName}`;
}

/**
 * 核对包身份已经是 @local/<目录名>。有 lib/client.js 时，其 load id 必须是同一个名字
 * @param pluginDir 插件或专家目录
 * @param dirName presets 下的目录名
 * @throws Error 包名或 load id 与目录名不一致
 */
export function assertDesktopPackageIdentity(pluginDir: string, dirName: string): void {
  const expected = desktopPackageName(dirName);
  const manifest = JSON.parse(readFileSync(join(pluginDir, 'package.json'), 'utf8')) as {
    name?: string;
  };
  if (manifest.name !== expected) {
    throw new Error(
      `插件 ${dirName} 的 package.json name 必须是 ${expected}，当前是 ${manifest.name ?? '空'}`,
    );
  }
  const clientPath = join(pluginDir, 'lib', 'client.js');
  if (!existsSync(clientPath)) return;
  const escaped = expected.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!new RegExp(`id:\\s*['"]${escaped}['"]`).test(readFileSync(clientPath, 'utf8'))) {
    throw new Error(`插件 ${dirName} 的 lib/client.js load id 必须是 ${expected}`);
  }
}
