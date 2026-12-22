import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';

/**
 * 运行时夹具只能落在系统临时目录。
 * Windows 上路径在盘符之后再出现冒号时，path.join 会把 `C:` 收成当前目录下的文件夹。
 */
function assertTempRuntimeDir(runtimeDir: string): void {
  if (process.platform === 'win32' && runtimeDir.slice(2).includes(':')) {
    throw new Error('runtime_fixture_outside_temp');
  }
  const root = resolve(tmpdir());
  const target = resolve(runtimeDir);
  const prefix = root.endsWith(sep) ? root : `${root}${sep}`;
  const fold = (value: string) => (process.platform === 'win32' ? value.toLowerCase() : value);
  if (!fold(target).startsWith(fold(prefix))) {
    throw new Error('runtime_fixture_outside_temp');
  }
}

/** 写出云 home 运行时目录最小布局（bin.js 存在即可过门闩） */
export function writeCloudHostRuntimeDir(runtimeDir: string, options?: { npmrc?: string }): void {
  assertTempRuntimeDir(runtimeDir);
  const binJs = join(runtimeDir, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js');
  mkdirSync(join(runtimeDir, 'node_modules', '@deepseek-ai', 'dsh', 'lib'), { recursive: true });
  writeFileSync(binJs, '/* cloud-host test stub */\n');
  if (options?.npmrc) {
    writeFileSync(join(runtimeDir, '.npmrc'), options.npmrc);
  }
  writeFileSync(join(runtimeDir, 'package-lock.json'), '{}');
}
