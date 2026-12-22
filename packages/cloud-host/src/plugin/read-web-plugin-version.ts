/**
 * @file 读取云 home web profile 已装插件版本
 * @desc 按 npm 包名读 profiles/web/node_modules 下 package.json version；不可读返回 null。
 * @author felix-he
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** 按 npm 包名读取已装插件的 package.json version */
export function readWebPluginVersion(homeHostPath: string, packageName: string): string | null {
  if (typeof packageName !== 'string' || packageName === '') return null;
  const segments = packageName.split('/');
  if (segments.some((s) => s === '' || s === '.' || s === '..')) return null;
  const pkgPath = join(
    homeHostPath,
    'profiles',
    'web',
    'node_modules',
    ...segments,
    'package.json',
  );
  try {
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { version?: unknown };
    return typeof pkg.version === 'string' && pkg.version !== '' ? pkg.version : null;
  } catch {
    return null;
  }
}
