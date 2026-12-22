/**
 * @file 宿主源戳单测
 * @desc 相对路径哈希与清单顺序无关，任一源文件变化则戳变。镜像构建用同一函数比对。
 * @author felix-he
 */
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hostSourceStamp } from '../host/source-stamp.mjs';

describe('hostSourceStamp（跨机器源码一致性）', () => {
  it('同内容稳定；改一个源文件则戳变', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-host-stamp-'));
    try {
      await mkdir(join(dir, 'src'), { recursive: true });
      await mkdir(join(dir, 'vendor', 'win-x86'), { recursive: true });
      await writeFile(join(dir, 'src', 'LauncherHost.cs'), 'class A {}');
      await writeFile(join(dir, 'vendor', 'WebView2Loader.dll'), 'dll');
      await writeFile(join(dir, 'vendor', 'win-x86', 'WebView2Loader.dll'), 'x86');
      await writeFile(join(dir, 'build.ps1'), 'echo ok');
      const stamp = await hostSourceStamp(dir);
      expect(await hostSourceStamp(dir)).toBe(stamp);
      await writeFile(join(dir, 'src', 'LauncherHost.cs'), 'class B {}');
      expect(await hostSourceStamp(dir)).not.toBe(stamp);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
