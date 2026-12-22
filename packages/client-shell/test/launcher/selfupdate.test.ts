// 启动器自举更新测试：注入式桩全覆盖（不触网 / 不碰真 exe / 不真 spawn）——
// dev 哨兵跳过 / 清单失败族（404·超时·坏 JSON·坏结构）/ 版本一致跳过 / 校验失败族（sha512·size，
// .part 清理）/ 换体成功（rename-swap + .old 残留语义 + spawn 参数）/ 换体第一步失败 /
// 换体第二步失败回滚（经 vi.doMock 部分桩 node:fs.renameSync 注入第二步失败）。
// sealed 形态经 vi.doMock 桩替 version 模块重载 selfupdate（真实源码恒为 dev 哨兵形态，
// isLauncherSealed 为构建期常量）；GUI 弹窗与真机换体由真机主线覆盖。
import type { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

// 桩 version 模块并重载 selfupdate（isLauncherSealed 为构建期常量——单测经模块重载控制形态）
async function loadSelfUpdate(version: string) {
  vi.resetModules();
  vi.doMock('../../src/launcher/version.js', () => ({
    LAUNCHER_VERSION: version,
    isLauncherSealed: version !== '__LAUNCHER_VERSION__',
  }));
  return import('../../src/launcher/selfupdate.js');
}

// ── 桩件 ──
const NEW_EXE = Buffer.concat([Buffer.from('sealed-launcher-exe-'), Buffer.alloc(4096, 9)]);
const NEW_SHA = createHash('sha512').update(NEW_EXE).digest('base64');
const LOCAL_VERSION = '0.2.1-rc.5-r1'; // 本机（桩）自烙版本：落后于服务端 r2
const OLD_CONTENT = 'old-launcher-content';

interface FetchCall {
  url: string;
  init?: RequestInit;
}

// 路由式 fetch 桩：manifest 与 exe 两端点各配 Response / 抛错；记录全部调用
function makeFetch(opts: { manifest?: Response | Error; exe?: Response | Error } = {}) {
  const calls: FetchCall[] = [];
  const doFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.endsWith('/updates/launcher/win-x64/manifest.json')) {
      if (opts.manifest instanceof Error) throw opts.manifest;
      return opts.manifest ?? new Response(null, { status: 404 });
    }
    if (opts.exe instanceof Error) throw opts.exe;
    return opts.exe ?? new Response(null, { status: 404 });
  };
  return { doFetch, calls };
}

// 清单 JSON（启动器版本清单端点契约形态；over 覆写待测字段）
function manifestBody(over: Record<string, unknown> = {}): Response {
  return new Response(
    JSON.stringify({
      desktopVersion: '0.2.1-rc.5',
      revision: 2,
      launcherVersion: '0.2.1-rc.5-r2',
      launcher: {
        sha512: NEW_SHA,
        size: NEW_EXE.length,
        url: '/updates/launcher/win-x64/launcher.exe',
      },
      ...over,
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

function exeBody(): Response {
  return new Response(NEW_EXE, { status: 200 });
}

interface SpawnCall {
  exe: string;
  args: string[];
  opts: { detached: boolean; stdio: string };
}

function spawnSpy() {
  const calls: SpawnCall[] = [];
  const spawnStub = ((
    exe: string,
    args: readonly string[],
    opts: { detached: boolean; stdio: string },
  ) => {
    calls.push({ exe, args: [...args], opts });
    return { unref: () => {} };
  }) as unknown as typeof spawn;
  return { spawnStub, calls };
}

// ── 目录与假 exe 生命周期 ──
let dir: string | undefined;

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
  vi.doUnmock('node:fs');
  vi.doUnmock('../../src/launcher/version.js');
});

function newDir(): string {
  dir = mkdtempSync(join(tmpdir(), 'dsh-selfupdate-test-'));
  return dir;
}

function fakeExe(d: string): string {
  const p = join(d, 'launcher.exe');
  writeFileSync(p, OLD_CONTENT);
  return p;
}

describe('maybeSelfUpdate（注入式桩全分支）', () => {
  it('dev 哨兵形态：直接跳过（无网络、无文件副作用）', async () => {
    const d = newDir();
    const execPath = fakeExe(d);
    const { doFetch, calls } = makeFetch();
    const { spawnStub } = spawnSpy();
    const { maybeSelfUpdate } = await loadSelfUpdate('__LAUNCHER_VERSION__'); // dev 哨兵
    await expect(
      maybeSelfUpdate('http://dsh.example.com', {
        fetch: doFetch,
        execPath,
        spawn: spawnStub,
        tmpDir: d,
      }),
    ).resolves.toBe(false);
    expect(calls).toEqual([]);
    expect(readFileSync(execPath, 'utf8')).toBe(OLD_CONTENT); // 无文件副作用
  });

  it('清单 404 / 500 → 降级 false，不下载不 spawn', async () => {
    for (const status of [404, 500]) {
      const d = newDir();
      const execPath = fakeExe(d);
      const { doFetch, calls } = makeFetch({ manifest: new Response(null, { status }) });
      const { spawnStub, calls: spawnCalls } = spawnSpy();
      const { maybeSelfUpdate } = await loadSelfUpdate(LOCAL_VERSION);
      await expect(
        maybeSelfUpdate('http://dsh.example.com', {
          fetch: doFetch,
          execPath,
          spawn: spawnStub,
          tmpDir: d,
        }),
      ).resolves.toBe(false);
      expect(calls).toHaveLength(1); // 仅清单请求
      expect(spawnCalls).toEqual([]);
      expect(readdirSync(d)).toEqual(['launcher.exe']);
    }
  });

  it('清单网络失败/超时（fetch 抛错）→ 降级 false', async () => {
    const d = newDir();
    const execPath = fakeExe(d);
    const { doFetch, calls } = makeFetch({ manifest: new Error('fetch failed') });
    const { spawnStub, calls: spawnCalls } = spawnSpy();
    const { maybeSelfUpdate } = await loadSelfUpdate(LOCAL_VERSION);
    await expect(
      maybeSelfUpdate('http://dsh.example.com', {
        fetch: doFetch,
        execPath,
        spawn: spawnStub,
        tmpDir: d,
      }),
    ).resolves.toBe(false);
    expect(calls).toHaveLength(1);
    expect(spawnCalls).toEqual([]);
  });

  it('清单坏 JSON → 降级 false，无 .part 残留', async () => {
    const d = newDir();
    const execPath = fakeExe(d);
    const { doFetch } = makeFetch({ manifest: new Response('not-json{{', { status: 200 }) });
    const { spawnStub } = spawnSpy();
    const { maybeSelfUpdate } = await loadSelfUpdate(LOCAL_VERSION);
    await expect(
      maybeSelfUpdate('http://dsh.example.com', {
        fetch: doFetch,
        execPath,
        spawn: spawnStub,
        tmpDir: d,
      }),
    ).resolves.toBe(false);
    expect(readdirSync(d)).toEqual(['launcher.exe']);
  });

  it('清单坏结构（缺 launcher / url 非绝对路径 / size 类型不对）→ 降级 false，不下载', async () => {
    const badBodies: Record<string, unknown>[] = [
      { desktopVersion: '0.2.1-rc.5', revision: 2, launcherVersion: '0.2.1-rc.5-r2' }, // 缺 launcher
      {
        launcherVersion: '0.2.1-rc.5-r2',
        launcher: { sha512: NEW_SHA, size: NEW_EXE.length, url: 'launcher.exe' },
      }, // url 相对路径
      {
        launcherVersion: '0.2.1-rc.5-r2',
        launcher: {
          sha512: NEW_SHA,
          size: `${NEW_EXE.length}`,
          url: '/updates/launcher/win-x64/launcher.exe',
        },
      }, // size 字符串
      { launcherVersion: 2, launcher: { sha512: NEW_SHA, size: 1, url: '/x' } }, // launcherVersion 非字符串
    ];
    for (const body of badBodies) {
      const d = newDir();
      const execPath = fakeExe(d);
      const { doFetch, calls } = makeFetch({
        manifest: new Response(JSON.stringify(body), { status: 200 }),
      });
      const { spawnStub } = spawnSpy();
      const { maybeSelfUpdate } = await loadSelfUpdate(LOCAL_VERSION);
      await expect(
        maybeSelfUpdate('http://dsh.example.com', {
          fetch: doFetch,
          execPath,
          spawn: spawnStub,
          tmpDir: d,
        }),
      ).resolves.toBe(false);
      expect(calls).toHaveLength(1); // 结构不过即止，不发起 exe 下载
    }
  });

  it('版本一致（清单版本 = 自烙版本）→ 无更新 false，仅清单一次请求', async () => {
    const d = newDir();
    const execPath = fakeExe(d);
    const { doFetch, calls } = makeFetch({
      manifest: manifestBody({ launcherVersion: '0.2.1-rc.5-r1' }),
    });
    const { spawnStub, calls: spawnCalls } = spawnSpy();
    const { maybeSelfUpdate } = await loadSelfUpdate(LOCAL_VERSION); // 本机 = r1，清单也 = r1
    await expect(
      maybeSelfUpdate('http://dsh.example.com', {
        fetch: doFetch,
        execPath,
        spawn: spawnStub,
        tmpDir: d,
      }),
    ).resolves.toBe(false);
    expect(calls).toHaveLength(1);
    expect(spawnCalls).toEqual([]);
  });

  it('sha512 不一致 → 清 .part 降级 false，exe 未动', async () => {
    const d = newDir();
    const execPath = fakeExe(d);
    const { doFetch } = makeFetch({
      manifest: manifestBody({
        launcher: {
          sha512: 'AAAAwrong==',
          size: NEW_EXE.length,
          url: '/updates/launcher/win-x64/launcher.exe',
        },
      }),
      exe: exeBody(),
    });
    const { spawnStub, calls: spawnCalls } = spawnSpy();
    const { maybeSelfUpdate } = await loadSelfUpdate(LOCAL_VERSION);
    await expect(
      maybeSelfUpdate('http://dsh.example.com', {
        fetch: doFetch,
        execPath,
        spawn: spawnStub,
        tmpDir: d,
      }),
    ).resolves.toBe(false);
    expect(readdirSync(d)).toEqual(['launcher.exe']); // .part 已清
    expect(readFileSync(execPath, 'utf8')).toBe(OLD_CONTENT);
    expect(spawnCalls).toEqual([]);
  });

  it('size 不一致（字节数 ≠ 清单值）→ 清 .part 降级 false', async () => {
    const d = newDir();
    const execPath = fakeExe(d);
    const { doFetch } = makeFetch({
      manifest: manifestBody({
        launcher: {
          sha512: NEW_SHA,
          size: NEW_EXE.length + 1,
          url: '/updates/launcher/win-x64/launcher.exe',
        },
      }),
      exe: exeBody(),
    });
    const { spawnStub } = spawnSpy();
    const { maybeSelfUpdate } = await loadSelfUpdate(LOCAL_VERSION);
    await expect(
      maybeSelfUpdate('http://dsh.example.com', {
        fetch: doFetch,
        execPath,
        spawn: spawnStub,
        tmpDir: d,
      }),
    ).resolves.toBe(false);
    expect(readdirSync(d)).toEqual(['launcher.exe']);
  });

  it('happy path：下载校验 → rename-swap（旧体入 .old）→ spawn 接续参数正确 → true', async () => {
    const d = newDir();
    const execPath = fakeExe(d);
    const { doFetch, calls } = makeFetch({ manifest: manifestBody(), exe: exeBody() });
    const { spawnStub, calls: spawnCalls } = spawnSpy();
    const { maybeSelfUpdate } = await loadSelfUpdate(LOCAL_VERSION);
    // serverUrl 尾斜杠规整 + 清单 URL 契约 + manifest 请求带超时信号
    const result = await maybeSelfUpdate('http://dsh.example.com/', {
      fetch: doFetch,
      execPath,
      spawn: spawnStub,
      tmpDir: d,
    });
    expect(result).toBe(true);
    expect(calls.map((c) => c.url)).toEqual([
      'http://dsh.example.com/updates/launcher/win-x64/manifest.json',
      'http://dsh.example.com/updates/launcher/win-x64/launcher.exe', // launcher.url 绝对路径拼接
    ]);
    expect(calls[0]!.init?.signal).toBeInstanceOf(AbortSignal); // 10s 超时接线
    // 换体结果：execPath = 新版本内容；.old = 旧内容（运行中镜像让位语义）；.part 已清
    expect(readFileSync(execPath).equals(NEW_EXE)).toBe(true);
    expect(readFileSync(`${execPath}.old`, 'utf8')).toBe(OLD_CONTENT);
    expect(readdirSync(d).sort()).toEqual(['launcher.exe', 'launcher.exe.old']);
    // spawn 接续契约：目标 = 新 exe；argv 去掉 argv[0] 原样透传；detached + stdio ignore
    expect(spawnCalls).toHaveLength(1);
    expect(spawnCalls[0]!.exe).toBe(execPath);
    expect(spawnCalls[0]!.args).toEqual(process.argv.slice(1));
    expect(spawnCalls[0]!.opts).toEqual({ detached: true, stdio: 'ignore' });
  });

  it('换体第一步失败（exe 不在位）→ 清 .part 降级 false，无 spawn 无 .old', async () => {
    const d = newDir();
    const execPath = join(d, 'launcher.exe'); // 刻意不创建：renameSync ENOENT
    const { doFetch } = makeFetch({ manifest: manifestBody(), exe: exeBody() });
    const { spawnStub, calls: spawnCalls } = spawnSpy();
    const { maybeSelfUpdate } = await loadSelfUpdate(LOCAL_VERSION);
    await expect(
      maybeSelfUpdate('http://dsh.example.com', {
        fetch: doFetch,
        execPath,
        spawn: spawnStub,
        tmpDir: d,
      }),
    ).resolves.toBe(false);
    expect(readdirSync(d)).toEqual([]); // .part 已清、无 .old
    expect(spawnCalls).toEqual([]);
  });

  it('换体第二步失败 → 回滚 .old 恢复原版本，清 .part，降级 false 不 spawn', async () => {
    const d = newDir();
    const execPath = fakeExe(d);
    const { doFetch } = makeFetch({ manifest: manifestBody(), exe: exeBody() });
    const { spawnStub, calls: spawnCalls } = spawnSpy();

    // 部分桩 node:fs：仅 renameSync 第 2 次调用（swap 第二步）注入失败，其余走真实实现
    const realFs = await import('node:fs');
    const realRename = realFs.renameSync;
    vi.resetModules();
    vi.doMock('node:fs', async (importOriginal) => {
      const actual = await importOriginal<typeof import('node:fs')>();
      let renames = 0;
      return {
        ...actual,
        renameSync: ((src: string, dst: string) => {
          renames += 1;
          if (renames === 2) throw new Error('injected EPERM（swap 第二步失败）');
          return realRename(src, dst);
        }) as typeof actual.renameSync,
      };
    });
    vi.doMock('../../src/launcher/version.js', () => ({
      LAUNCHER_VERSION: LOCAL_VERSION,
      isLauncherSealed: true,
    }));
    const { maybeSelfUpdate } = await import('../../src/launcher/selfupdate.js');

    await expect(
      maybeSelfUpdate('http://dsh.example.com', {
        fetch: doFetch,
        execPath,
        spawn: spawnStub,
        tmpDir: d,
      }),
    ).resolves.toBe(false);
    expect(readFileSync(execPath, 'utf8')).toBe(OLD_CONTENT); // 回滚：当前版本回原位
    expect(existsSync(`${execPath}.old`)).toBe(false); // .old 已被回滚消费
    expect(readdirSync(d)).toEqual(['launcher.exe']); // .part 已清
    expect(spawnCalls).toEqual([]);
    vi.doUnmock('node:fs'); // 后续用例恢复真实 fs（含回滚 rename 走真实实现）
  });
});
