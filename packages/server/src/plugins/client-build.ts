/**
 * @file 企业插件客户端构建
 * @desc 发现带 scripts/build.mjs 的插件并逐个执行。没有构建脚本的插件不改写。
 *   任一失败即停止，调用方不得继续装入 home 或打包。
 * @author felix-he
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** 一次客户端构建的结果 */
export type ClientBuildResult =
  { ok: true; names: string[] } | { ok: false; name: string; status: number };

/**
 * 列出含 scripts/build.mjs 的插件目录名（按名称排序）
 * @param pluginsDir 企业插件集根目录
 * @returns 插件目录名
 */
export function listClientBuildPlugins(pluginsDir: string): string[] {
  if (!existsSync(pluginsDir)) return [];
  const names: string[] = [];
  for (const name of readdirSync(pluginsDir)) {
    if (existsSync(join(pluginsDir, name, 'scripts', 'build.mjs'))) names.push(name);
  }
  names.sort();
  return names;
}

/**
 * 执行每个插件的 scripts/build.mjs。第一个非 0 退出即返回，不再执行后续插件
 * @param pluginsDir 企业插件集根目录
 * @param execPath 用于执行构建脚本的 node 可执行文件
 * @returns 成功时为已构建的插件名；失败时为失败的插件名与退出码
 */
export function runClientBuilds(
  pluginsDir: string,
  execPath: string = process.execPath,
): ClientBuildResult {
  const names = listClientBuildPlugins(pluginsDir);
  for (const name of names) {
    const script = join(pluginsDir, name, 'scripts', 'build.mjs');
    const result = spawnSync(execPath, [script], { stdio: 'inherit' });
    if (result.status !== 0) return { ok: false, name, status: result.status ?? 1 };
  }
  return { ok: true, names };
}
