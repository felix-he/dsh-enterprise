/**
 * @file 列举 web profile 已装插件包名
 * @desc 扫描 profiles/web/node_modules；技能不通过此路径安装。
 * @author felix-he
 */
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * 返回已安装的 npm 包名（含 scope）
 */
export function listInstalledWebPluginPackageNames(homeHostPath: string): string[] {
  const root = join(homeHostPath, 'profiles', 'web', 'node_modules');
  try {
    return listPackageNames(root).sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}

/** 递归收集 node_modules 目录下的包名（含 scope 包） */
function listPackageNames(dir: string): string[] {
  const entries = readdirSync(dir);
  const out: string[] = [];
  for (const name of entries) {
    if (name === '.' || name === '..') continue;
    const full = join(dir, name);
    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    if (!st.isDirectory()) continue;
    if (name.startsWith('@')) {
      for (const scoped of listPackageNames(full)) {
        out.push(`${name}/${scoped}`);
      }
      continue;
    }
    out.push(name);
  }
  return out;
}
