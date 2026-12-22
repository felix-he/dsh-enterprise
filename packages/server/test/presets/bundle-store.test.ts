// bundle 落盘单元测试（临时目录注入 DATA_DIR）
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import {
  bundleAbsPath,
  dataAbsPath,
  dataBaseName,
  dataRelPath,
  readBundleFileSync,
  removeBundle,
  storeBundle,
} from '../../src/presets/bundle-store.js';

const cleanups: string[] = [];

afterEach(async () => {
  for (const dir of cleanups.splice(0)) await rm(dir, { recursive: true, force: true });
});

describe('bundle-store', () => {
  it('落盘 + sha256 + 相对路径', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'bundle-test-'));
    cleanups.push(dir);
    process.env.DATA_DIR = dir;

    const data = Buffer.from('fake tar content');
    const stored = await storeBundle('demo-preset', '1.0.0', data);

    expect(stored.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(stored.size).toBe(data.length);
    expect(stored.relPath).toBe('bundles/demo-preset/1.0.0.tar');

    const onDisk = await readFile(bundleAbsPath(stored.relPath));
    expect(onDisk.equals(data)).toBe(true);

    delete process.env.DATA_DIR;
  });

  it('readBundleFileSync 不存在为 null', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'bundle-read-miss-'));
    cleanups.push(dir);
    process.env.DATA_DIR = dir;
    expect(readBundleFileSync(join('bundles', 'none', 'x.tar'))).toBeNull();
    delete process.env.DATA_DIR;
  });

  it('readBundleFileSync 存在时字节一致', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'bundle-read-'));
    cleanups.push(dir);
    process.env.DATA_DIR = dir;

    const data = Buffer.from('tar-bytes');
    const stored = await storeBundle('demo-preset', '2.0.0', data);
    const buf = readBundleFileSync(stored.relPath);
    expect(buf).not.toBeNull();
    expect(buf!.equals(data)).toBe(true);

    delete process.env.DATA_DIR;
  });

  it('dataRelPath 落库恒定正斜杠；dataAbsPath 兼容反斜杠历史值', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'data-path-'));
    cleanups.push(dir);
    process.env.DATA_DIR = dir;
    const rel = dataRelPath('desktop-packages', 'win-x64', '1.0.0', 'a.zip');
    expect(rel).toBe('desktop-packages/win-x64/1.0.0/a.zip');
    expect(rel).not.toContain('\\');
    const legacy = rel.replaceAll('/', '\\');
    const { writeFile, mkdir: mkdirAsync } = await import('node:fs/promises');
    const abs = dataAbsPath(legacy);
    await mkdirAsync(dirname(abs), { recursive: true });
    await writeFile(abs, 'ok');
    expect(dataAbsPath(legacy).endsWith(join('1.0.0', 'a.zip'))).toBe(true);
    delete process.env.DATA_DIR;
  });

  it('dataBaseName：未归一反斜杠路径 posix.basename 为整段；dataBaseName 得文件名', () => {
    const legacyZip = 'desktop-packages\\win-x64\\0.2.2-rc.5\\dsh-enterprise-0.2.2-rc.5-r3.zip';
    expect(posix.basename(legacyZip)).toBe(legacyZip);
    expect(dataBaseName(legacyZip)).toBe('dsh-enterprise-0.2.2-rc.5-r3.zip');
    const legacyExe =
      'desktop-packages\\win-x64\\0.2.2-rc.5\\deepseek-harness-0.2.2-rc.5-win-x64.exe';
    expect(posix.basename(legacyExe)).toBe(legacyExe);
    expect(dataBaseName(legacyExe)).toBe('deepseek-harness-0.2.2-rc.5-win-x64.exe');
    expect(posix.basename(legacyExe) === 'deepseek-harness-0.2.2-rc.5-win-x64.exe').toBe(false);
  });

  it('removeBundle 幂等（不存在不抛错）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'bundle-test-'));
    cleanups.push(dir);
    process.env.DATA_DIR = dir;
    await expect(removeBundle(join('bundles', 'none', 'x.tar'))).resolves.toBeUndefined();
    delete process.env.DATA_DIR;
  });
});
