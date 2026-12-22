/**
 * @file 开发企业 home 插件覆盖
 * @desc 只覆盖 home 里已经存在的插件目录内容，不创建目录、不写 insert、不调用同步。
 *   目录不存在表示这个 home 还没有经过一次同步把该插件物化出来。
 *   源码包名已经是 @local/<插件名>，覆盖时不改写。
 * @author felix-he
 */
import { cpSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { assertDesktopPackageIdentity } from '@dsh-enterprise/shared';

/** 覆盖成功后打印给开发人员的下一步，原文固定 */
export const DEV_HOME_NEXT_STEP =
  '完全退出桌面后执行 pnpm --filter @dsh-enterprise/client-shell dev start。不要用启动器同步来查看这次改动，同步会盖掉刚写入的文件。';

/**
 * 企业 home：与壳 HOME_DIR 同一规则（DSH_ENT_DIR 未设置时为 ~/.dsh-enterprise，其下 home）
 * @returns 企业 home 绝对路径
 */
export function enterpriseHomeDir(): string {
  const shell = process.env.DSH_ENT_DIR ?? join(homedir(), '.dsh-enterprise');
  return join(shell, 'home');
}

/**
 * 插件在企业 home 中的套件目录
 * @param homeDir 企业 home
 * @param name 插件目录名
 * @returns enterprise/plugins/<name>
 */
export function enterprisePluginDir(homeDir: string, name: string): string {
  return join(homeDir, 'enterprise', 'plugins', name);
}

/** 覆盖 home 插件目录的结果 */
export type InstallDevHomeResult = { ok: true } | { ok: false; missing: string[] };

/**
 * home 缺少插件时的失败说明
 * @param missing 尚不存在的插件目录名
 * @returns 命令行错误文案
 */
export function missingPluginMessage(missing: string[]): string {
  return `这个 home 还没有插件 ${missing.join('、')}，需要先完成过一次同步。`;
}

/**
 * 用仓库里的插件目录覆盖 home 中已有的 enterprise/plugins 目录。保留目标目录本身，只替换其内容
 * @param pluginsDir 企业插件集根目录
 * @param homeDir 企业 home
 * @param names 要覆盖的插件目录名（已经构建过的那些）
 * @returns 全部已存在则覆盖成功；任一不存在则一个都不写
 */
export function installBuiltPlugins(
  pluginsDir: string,
  homeDir: string,
  names: string[],
): InstallDevHomeResult {
  const missing = names.filter((name) => !existsSync(enterprisePluginDir(homeDir, name)));
  if (missing.length > 0) return { ok: false, missing };
  for (const name of names) {
    assertDesktopPackageIdentity(join(pluginsDir, name), name);
  }
  for (const name of names) {
    const dest = enterprisePluginDir(homeDir, name);
    for (const child of readdirSync(dest)) {
      rmSync(join(dest, child), { recursive: true, force: true });
    }
    cpSync(join(pluginsDir, name), dest, { recursive: true });
  }
  return { ok: true };
}
