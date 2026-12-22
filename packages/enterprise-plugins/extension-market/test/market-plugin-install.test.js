// 插件安装域单测：官方 CLI 通道执行器（定位锚 / spawn 形状与 exit 分支 / 超时树杀）、
// CLI 形态转换器（package/ 前缀回环 + bundleDependencies 注入 / 合并去重 / 确定性）、
// 插件事务决策树（全新家族 / 升级同路径 / 幂等 / CLI 失败 / 落位不符 / 家族缺失 /
// 契约不符零暂存零 CLI / 暂存形态断言）与 plugin_install 工具壳插件面（schema 插件分支 /
// render 三态 + 家族行 / description 口径）。夹具全部为 mkdtempSync 临时目录 + vendored
// 打包器产 tar，不依赖环境变量、不发网络——CLI 真实通道与 installExtension 网络分发面
// 由 verify-extension-market 对真 server 覆盖；本地环境错误分支在 market-install.test.js。
/* global queueMicrotask, setTimeout */
import { Buffer } from 'node:buffer';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import process from 'node:process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { packPluginSource, packSkillDir } from '../lib/extension-pack.js';
import {
  applyPluginInstall,
  buildCliTarBuffer,
  DEFAULT_ADD_TIMEOUT_MS,
  parseTarEntries,
  planPluginInstall,
  resolveDshCliPath,
  runDshPluginAdd,
} from '../lib/market.js';
import { pluginInstallTool } from '../lib/install-tool.js';

// 官方 CLI 读回的 .market-cache 暂存为 gzip(ustar)；单测解包与假执行器共用
function stagedCacheBytes(filePath) {
  const raw = readFileSync(filePath);
  if (raw.length >= 2 && raw[0] === 0x1f && raw[1] === 0x8b) return gunzipSync(raw);
  return raw;
}

// 临时目录即假 DSH_HOME（profile node_modules 与 .market-cache 均在其下）
let dir;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dsh-market-plugin-install-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

// ── 插件包夹具：主包（npm 名 + dsh.bundle.patch 契约）+ 可选关联包，vendored 打包器产 tar ──
function buildPluginFixture(mainName, version, options = {}) {
  const mainDir = join(dir, 'pkgs', mainName);
  mkdirSync(join(mainDir, 'lib'), { recursive: true });
  const pkg = {
    name: mainName,
    version,
    type: 'module',
    main: 'lib/index.js',
    dsh: { bundle: { patch: './cordis.patch.yml' } },
  };
  if (options.bundleDependencies) pkg.bundleDependencies = options.bundleDependencies;
  writeFileSync(join(mainDir, 'package.json'), JSON.stringify(pkg, null, 2), 'utf8');
  writeFileSync(
    join(mainDir, 'cordis.patch.yml'),
    `- insert:\n    - id: ${mainName}\n      name: '${mainName}'\n`,
    'utf8',
  );
  writeFileSync(join(mainDir, 'lib', 'index.js'), `export const v = '${version}';\n`, 'utf8');
  if (options.deepPath) {
    let deep = mainDir;
    for (const seg of options.deepPath) {
      deep = join(deep, seg);
      mkdirSync(deep, { recursive: true });
      writeFileSync(join(deep, 'note.md'), `deep ${seg}`, 'utf8');
    }
  }

  const siblingDirs = [];
  for (const sibName of options.siblings ?? []) {
    const sibDir = join(dir, 'pkgs', sibName);
    mkdirSync(join(sibDir, 'lib'), { recursive: true });
    writeFileSync(
      join(sibDir, 'package.json'),
      JSON.stringify({ name: sibName, version, type: 'module', main: 'lib/index.js' }, null, 2),
      'utf8',
    );
    writeFileSync(join(sibDir, 'lib', 'index.js'), `export const kind = '${sibName}';\n`, 'utf8');
    siblingDirs.push(sibDir);
  }
  const packed = packPluginSource(mainDir, siblingDirs);
  return { mainDir, siblingDirs, packed };
}

// ── 假 CLI 执行器（注入缝）：记录契约形状 + 按 package/ 布局把暂存 tar 物化进夹具
// home 的 profile node_modules（模拟官方通道 bundled 落位；mode 控制失败/不落位/缺家族）；
// emit 输出块序列经 opts.onOutput 回放（模拟 CLI 流式输出——onStage 行事件测试锚）──
function makeFakeExecAdd(calls, mode = 'full', emit = []) {
  return async (opts) => {
    calls.push(opts);
    for (const text of emit) opts.onOutput?.(text);
    if (mode === 'fail') {
      return { ok: false, message: '官方插件安装命令失败（退出码 1）：依赖解析失败' };
    }
    if (mode === 'noop') return { ok: true, stdoutTail: '', stderrTail: '' };
    const entries = parseTarEntries(stagedCacheBytes(opts.tarPath));
    const rootPkg = JSON.parse(
      entries.find((e) => e.path === 'package/package.json').data.toString('utf8'),
    );
    const profileName = opts.profile === 'web' ? 'web' : 'desktop';
    const pkgRoot = join(
      opts.dshHome,
      'profiles',
      profileName,
      'node_modules',
      ...rootPkg.name.split('/'),
    );
    for (const e of entries) {
      if (!e.path.startsWith('package/')) continue;
      const rest = e.path.slice('package/'.length);
      if (mode === 'main-only' && rest.startsWith('node_modules/')) continue;
      const dest = join(pkgRoot, rest);
      if (e.type === 'dir') mkdirSync(dest, { recursive: true });
      else {
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, e.data);
      }
    }
    return { ok: true, stdoutTail: '', stderrTail: '' };
  };
}

// ── CLI 定位锚 ─────────────────────────────────────────────────────────────
describe('resolveDshCliPath（argv 入口优先 + execPath 祖先层探测）', () => {
  const cliFileName = () => (process.platform === 'win32' ? 'dsh.cmd' : 'dsh');
  const plantCli = (hostDir) => {
    const cliPath = join(hostDir, 'resources', 'runtime', 'cli', 'bin', cliFileName());
    mkdirSync(dirname(cliPath), { recursive: true });
    writeFileSync(cliPath, 'stub', 'utf8');
    return cliPath;
  };

  it('argv 入口 bin.js 优先于安装树 dsh.cmd', () => {
    const hostDir = join(dir, 'argv-host');
    plantCli(hostDir);
    const binPath = join(hostDir, 'runtime', 'bin.js');
    mkdirSync(dirname(binPath), { recursive: true });
    writeFileSync(binPath, '#!/usr/bin/env node\n', 'utf8');
    const execCli = join(hostDir, 'DeepSeek Harness.exe');
    writeFileSync(execCli, '');
    expect(resolveDshCliPath(execCli, binPath)).toBe(binPath);
  });

  it('安装根一层命中（execPath 同级 resources 布局，含空格路径）', () => {
    const hostDir = join(dir, 'host with space');
    const cliPath = plantCli(hostDir);
    expect(resolveDshCliPath(join(hostDir, 'DeepSeek Harness.exe'))).toBe(cliPath);
  });

  it('祖先层命中（宿主在安装树深处）', () => {
    const hostDir = join(dir, 'host');
    const cliPath = plantCli(hostDir);
    expect(resolveDshCliPath(join(hostDir, 'sub', 'deep', 'tool.exe'))).toBe(cliPath);
  });

  it('未命中返回 null（无 CLI 相对布局）', () => {
    mkdirSync(join(dir, 'elsewhere'), { recursive: true });
    expect(resolveDshCliPath(join(dir, 'elsewhere', 'tool.exe'))).toBeNull();
  });
});

// ── CLI 执行器 ─────────────────────────────────────────────────────────────
describe('runDshPluginAdd（spawn 注入缝与真实 .cmd 夹具）', () => {
  // 写入 profiles/<profile>/node_modules/.modules.yaml 单测夹具（body 可覆盖默认 packageManager 行）
  function writeModulesYaml(profile, version, body) {
    const nmDir = join(dir, 'profiles', profile, 'node_modules');
    mkdirSync(nmDir, { recursive: true });
    writeFileSync(join(nmDir, '.modules.yaml'), body ?? `packageManager: pnpm@${version}\n`);
  }

  describe('corepack prepare（.modules.yaml packageManager 对齐）', () => {
    it('有 packageManager 时 prepareImpl 先于 spawnImpl，env 带 DSH_HOME', async () => {
      writeModulesYaml('web', '10.16.0');
      const order = [];
      const prepareImpl = vi.fn(async (command, opts) => {
        order.push('prepare');
        expect(command).toBe('corepack prepare pnpm@10.16.0 --activate');
        expect(opts.cwd).toBe(dir);
        expect(opts.env.DSH_HOME).toBe(dir);
        return { ok: true };
      });
      const spawnImpl = vi.fn(() => {
        order.push('plugin');
        return fakeChild();
      });
      const res = await runDshPluginAdd({
        cliPath: 'C:\\dsh.cmd',
        tarPath: 'C:\\e1.tar',
        dshHome: dir,
        profile: 'web',
        prepareImpl,
        spawnImpl,
      });
      expect(res.ok).toBe(true);
      expect(prepareImpl).toHaveBeenCalledTimes(1);
      expect(spawnImpl).toHaveBeenCalledTimes(1);
      expect(order).toEqual(['prepare', 'plugin']);
    });

    it('无 .modules.yaml 时不调 prepareImpl', async () => {
      const prepareImpl = vi.fn();
      const spawnImpl = vi.fn(() => fakeChild());
      await runDshPluginAdd({
        cliPath: 'C:\\dsh.cmd',
        tarPath: 'C:\\e1.tar',
        dshHome: dir,
        prepareImpl,
        spawnImpl,
      });
      expect(prepareImpl).not.toHaveBeenCalled();
      expect(spawnImpl).toHaveBeenCalledTimes(1);
    });

    it('prepareImpl 失败时不 spawn 官方命令，message 不含企业桌面', async () => {
      writeModulesYaml('desktop', '10.16.0');
      const prepareImpl = vi.fn(async () => ({
        ok: false,
        message: '未能把当前环境的 pnpm 对齐到该 profile 已记录的 pnpm 版本，已中止安装',
      }));
      const spawnImpl = vi.fn();
      const res = await runDshPluginAdd({
        cliPath: 'C:\\dsh.cmd',
        tarPath: 'C:\\e1.tar',
        dshHome: dir,
        prepareImpl,
        spawnImpl,
      });
      expect(res.ok).toBe(false);
      expect(res.message).toContain('pnpm 对齐');
      expect(res.message).not.toContain('企业桌面');
      expect(spawnImpl).not.toHaveBeenCalled();
    });
  });

  // 微型假子进程：注册即回放 stdout/stderr 与 exit/error（注入缝下的形状与分支断言）；
  // stdout/stderr 单串回放单块，stdoutChunks/stderrChunks 数组逐块回放（多块流式——
  // onOutput 断言锚）；hang=true 模拟长驻进程（超时分支：不回放 exit，仅响应 kill）
  function fakeChild({
    code = 0,
    stdout = '',
    stderr = '',
    stdoutChunks = null,
    stderrChunks = null,
    error = null,
    hang = false,
    killed = [],
  } = {}) {
    return {
      pid: 4242,
      stdout: {
        on(_event, cb) {
          if (stdoutChunks) for (const text of stdoutChunks) cb(Buffer.from(text, 'utf8'));
          else if (stdout !== '') cb(Buffer.from(stdout, 'utf8'));
        },
      },
      stderr: {
        on(_event, cb) {
          if (stderrChunks) for (const text of stderrChunks) cb(Buffer.from(text, 'utf8'));
          else if (stderr !== '') cb(Buffer.from(stderr, 'utf8'));
        },
      },
      on(event, cb) {
        if (event === 'exit' && error === null && !hang) queueMicrotask(() => cb(code));
        if (event === 'error' && error !== null) queueMicrotask(() => cb(error));
      },
      kill() {
        killed.push('SIGKILL');
      },
    };
  }

  it('bin.js 入口：命令以 node 包裹路径', async () => {
    let captured;
    const binPath = join(dir, 'opt', 'dsh-runtime', 'lib', 'bin.js');
    mkdirSync(dirname(binPath), { recursive: true });
    writeFileSync(binPath, '#!/usr/bin/env node\n', 'utf8');
    const res = await runDshPluginAdd({
      cliPath: binPath,
      tarPath: join(dir, 'e1.tar'),
      dshHome: dir,
      spawnImpl: (command, opts) => {
        captured = { command, opts };
        return fakeChild();
      },
    });
    expect(res.ok).toBe(true);
    expect(captured.command).toBe(
      `node "${binPath}" plugin --profile desktop add "${join(dir, 'e1.tar')}"`,
    );
  });

  it('web profile：命令含 plugin --profile web add，不含 desktop', async () => {
    let captured;
    const res = await runDshPluginAdd({
      cliPath: 'C:\\dsh.cmd',
      tarPath: 'C:\\e1.tar',
      dshHome: dir,
      profile: 'web',
      spawnImpl: (command, opts) => {
        captured = { command, opts };
        return fakeChild();
      },
    });
    expect(res.ok).toBe(true);
    expect(captured.command).toBe('"C:\\dsh.cmd" plugin --profile web add "C:\\e1.tar"');
    expect(captured.command).not.toContain('desktop');
  });

  it('非法 profile：不执行 spawn，失败闭合', async () => {
    let spawned = false;
    const res = await runDshPluginAdd({
      cliPath: 'C:\\dsh.cmd',
      tarPath: 'C:\\e1.tar',
      dshHome: dir,
      profile: '../escape',
      spawnImpl: () => {
        spawned = true;
        return fakeChild();
      },
    });
    expect(res.ok).toBe(false);
    expect(spawned).toBe(false);
    expect(res.message).toContain('profile');
  });

  it('命令形状：双引号包裹 + 固定参数面 + DSH_HOME 注入 + cwd（含空格路径）', async () => {
    let captured;
    const res = await runDshPluginAdd({
      cliPath: 'C:\\tools with space\\dsh.cmd',
      tarPath: 'C:\\cache with space\\e1.tar',
      dshHome: dir,
      spawnImpl: (command, opts) => {
        captured = { command, opts };
        return fakeChild();
      },
    });
    expect(res.ok).toBe(true);
    expect(captured.command).toBe(
      '"C:\\tools with space\\dsh.cmd" plugin --profile desktop add "C:\\cache with space\\e1.tar"',
    );
    expect(captured.opts.cwd).toBe(dir);
    expect(captured.opts.env.DSH_HOME).toBe(dir);
    expect(captured.opts.shell).toBe(true);
  });

  describe('web profile storeDir（npm_config_store_dir 仅 plugin spawn）', () => {
    const storePosix = '/dsh-home/.pnpm-store/v10';

    it('web 且有 storeDir：plugin spawn env 注入，命令不含路径；prepare env 不新增', async () => {
      writeModulesYaml('web', '10.16.0', `packageManager: pnpm@10.16.0\nstoreDir: ${storePosix}\n`);
      let prepareEnv;
      let spawnCaptured;
      const prepareImpl = vi.fn(async (_command, opts) => {
        prepareEnv = opts.env;
        return { ok: true };
      });
      const spawnImpl = vi.fn((command, opts) => {
        spawnCaptured = { command, opts };
        return fakeChild();
      });
      const res = await runDshPluginAdd({
        cliPath: 'C:\\dsh.cmd',
        tarPath: 'C:\\e1.tar',
        dshHome: dir,
        profile: 'web',
        prepareImpl,
        spawnImpl,
      });
      expect(res.ok).toBe(true);
      expect(spawnCaptured.command).toBe('"C:\\dsh.cmd" plugin --profile web add "C:\\e1.tar"');
      expect(spawnCaptured.command).not.toContain('pnpm-store');
      expect(spawnCaptured.opts.env.npm_config_store_dir).toBe(storePosix);
      if (process.env.npm_config_store_dir === undefined) {
        expect(prepareEnv.npm_config_store_dir).toBeUndefined();
      } else {
        expect(prepareEnv.npm_config_store_dir).toBe(process.env.npm_config_store_dir);
      }
    });

    it('web 无 storeDir（可有 packageManager）：spawn 不新增 npm_config_store_dir', async () => {
      writeModulesYaml('web', '10.16.0');
      let spawnEnv;
      await runDshPluginAdd({
        cliPath: 'C:\\dsh.cmd',
        tarPath: 'C:\\e1.tar',
        dshHome: dir,
        profile: 'web',
        prepareImpl: vi.fn(async () => ({ ok: true })),
        spawnImpl: (_command, opts) => {
          spawnEnv = opts.env;
          return fakeChild();
        },
      });
      if (process.env.npm_config_store_dir === undefined) {
        expect(spawnEnv.npm_config_store_dir).toBeUndefined();
      } else {
        expect(spawnEnv.npm_config_store_dir).toBe(process.env.npm_config_store_dir);
      }
    });

    it('desktop 有 storeDir：spawn 不因 yaml 写入 npm_config_store_dir', async () => {
      writeModulesYaml(
        'desktop',
        '10.16.0',
        `packageManager: pnpm@10.16.0\nstoreDir: ${storePosix}\n`,
      );
      let spawnEnv;
      const res = await runDshPluginAdd({
        cliPath: 'C:\\dsh.cmd',
        tarPath: 'C:\\e1.tar',
        dshHome: dir,
        profile: 'desktop',
        prepareImpl: vi.fn(async () => ({ ok: true })),
        spawnImpl: (_command, opts) => {
          spawnEnv = opts.env;
          return fakeChild();
        },
      });
      expect(res.ok).toBe(true);
      expect(spawnEnv.npm_config_store_dir).not.toBe(storePosix);
      if (process.env.npm_config_store_dir === undefined) {
        expect(spawnEnv.npm_config_store_dir).toBeUndefined();
      }
    });
  });

  it('exit 0 → ok 携输出尾部；exit 非 0 → 退出码 + 输出尾部中文失败', async () => {
    const ok = await runDshPluginAdd({
      cliPath: 'C:\\dsh.cmd',
      tarPath: 'C:\\e1.tar',
      dshHome: dir,
      spawnImpl: () => fakeChild({ code: 0, stdout: 'done', stderr: 'warn-line' }),
    });
    expect(ok.ok).toBe(true);
    expect(ok.stdoutTail).toContain('done');

    const fail = await runDshPluginAdd({
      cliPath: 'C:\\dsh.cmd',
      tarPath: 'C:\\e1.tar',
      dshHome: dir,
      spawnImpl: () => fakeChild({ code: 3, stderr: 'ERR_PNPM_FETCH_404 not found' }),
    });
    expect(fail.ok).toBe(false);
    expect(fail.message).toContain('退出码 3');
    expect(fail.message).toContain('ERR_PNPM_FETCH_404');
  });

  it('exit 非 0 且仅 stdout 含 ERR_PNPM_UNEXPECTED_STORE：失败 message 带原文', async () => {
    const res = await runDshPluginAdd({
      cliPath: 'C:\\dsh.cmd',
      tarPath: 'C:\\e1.tar',
      dshHome: dir,
      spawnImpl: () =>
        fakeChild({
          code: 1,
          stdout:
            'ERR_PNPM_UNEXPECTED_STORE\nThe store at "/dsh-home/.local/share/pnpm/store/v11" is not used',
          stderr: '',
        }),
    });
    expect(res.ok).toBe(false);
    expect(res.message).toContain('退出码 1');
    expect(res.message).toContain('ERR_PNPM_UNEXPECTED_STORE');
    expect(res.message).not.toContain('企业桌面');
  });

  it('启动失败（error 事件）→ 中文失败不抛出', async () => {
    const res = await runDshPluginAdd({
      cliPath: 'C:\\missing\\dsh.cmd',
      tarPath: 'C:\\e1.tar',
      dshHome: dir,
      spawnImpl: () => fakeChild({ error: new Error('spawn ENOENT') }),
    });
    expect(res.ok).toBe(false);
    expect(res.message).toContain('启动失败');
  });

  it('onOutput：stdout/stderr 块到达即回调块文本（原样透传，行解析归消费方）', async () => {
    const texts = [];
    const res = await runDshPluginAdd({
      cliPath: 'C:\\dsh.cmd',
      tarPath: 'C:\\e1.tar',
      dshHome: dir,
      spawnImpl: () =>
        fakeChild({
          stdoutChunks: ['Progress: resolved 30, ', 'downloaded 29, done\n'],
          stderrChunks: ['dsh: warning: fixture declares no dsh.bundle\n'],
        }),
      onOutput: (text) => texts.push(text),
    });
    expect(res.ok).toBe(true);
    expect(texts).toEqual([
      'Progress: resolved 30, ',
      'downloaded 29, done\n',
      'dsh: warning: fixture declares no dsh.bundle\n',
    ]);
    // 输出尾部捕获不受 onOutput 接线影响
    expect(res.stdoutTail).toContain('downloaded 29, done');
    expect(res.stderrTail).toContain('no dsh.bundle');
  });

  it('onOutput 缺省与非函数：零回调、返回形态不变', async () => {
    const absent = await runDshPluginAdd({
      cliPath: 'C:\\dsh.cmd',
      tarPath: 'C:\\e1.tar',
      dshHome: dir,
      spawnImpl: () => fakeChild({ stdout: 'plain-tail', stderr: 'warn' }),
    });
    expect(absent).toEqual({ ok: true, stdoutTail: 'plain-tail', stderrTail: 'warn' });
    const notFn = await runDshPluginAdd({
      cliPath: 'C:\\dsh.cmd',
      tarPath: 'C:\\e1.tar',
      dshHome: dir,
      spawnImpl: () => fakeChild({ stdout: 'plain-tail', stderr: 'warn' }),
      onOutput: 'not-a-function',
    });
    expect(notFn).toEqual({ ok: true, stdoutTail: 'plain-tail', stderrTail: 'warn' });
  });

  it('超时 → 树杀 + 中文超时失败（默认超时 600 秒导出面）', async () => {
    expect(DEFAULT_ADD_TIMEOUT_MS).toBe(600_000);
    const killed = [];
    const res = await runDshPluginAdd({
      cliPath: 'C:\\dsh.cmd',
      tarPath: 'C:\\e1.tar',
      dshHome: dir,
      timeoutMs: 120,
      spawnImpl: () => fakeChild({ hang: true, killed }),
    });
    expect(res.ok).toBe(false);
    expect(res.message).toContain('超时');
    if (process.platform !== 'win32') expect(killed).toContain('SIGKILL'); // win32 走 taskkill 树杀
  });

  it('参数缺失 → 中文失败（cliPath / tarPath / dshHome 三分支）', async () => {
    const noCli = await runDshPluginAdd({ tarPath: 'C:\\e1.tar', dshHome: dir });
    expect(noCli.ok).toBe(false);
    expect(noCli.message).toContain('CLI 路径缺失');
    const noTar = await runDshPluginAdd({ cliPath: 'C:\\dsh.cmd', dshHome: dir });
    expect(noTar.ok).toBe(false);
    expect(noTar.message).toContain('安装包路径缺失');
    const noHome = await runDshPluginAdd({ cliPath: 'C:\\dsh.cmd', tarPath: 'C:\\e1.tar' });
    expect(noHome.ok).toBe(false);
    expect(noHome.message).toContain('home 缺失');
  });

  // 真实 .cmd 夹具（win32；posix 无 .cmd 形态跳过）：经 shell 真实执行链
  const win32Only = process.platform === 'win32' ? it : it.skip;
  win32Only('真实 .cmd：exit 0 / 非 0 / 含空格路径引号传递', async () => {
    const cmdDir = join(dir, 'cli with space');
    mkdirSync(cmdDir, { recursive: true });
    const cmdPath = join(cmdDir, 'dsh-fake.cmd');
    writeFileSync(cmdPath, '@echo off\r\necho ran %*\r\nexit /b 0\r\n', 'utf8');
    const tarPath = join(cmdDir, 'some tar name.tar');
    writeFileSync(tarPath, 'x', 'utf8');
    const ok = await runDshPluginAdd({ cliPath: cmdPath, tarPath, dshHome: dir });
    expect(ok.ok).toBe(true);
    expect(ok.stdoutTail).toContain('--profile desktop add');

    const failCmd = join(cmdDir, 'dsh-fail.cmd');
    writeFileSync(failCmd, '@echo off\r\necho boom 1>&2\r\nexit /b 7\r\n', 'utf8');
    const fail = await runDshPluginAdd({ cliPath: failCmd, tarPath, dshHome: dir });
    expect(fail.ok).toBe(false);
    expect(fail.message).toContain('退出码 7');
    expect(fail.message).toContain('boom');
  });

  win32Only('真实 .cmd：超时树杀（长驻命令被终止后立即返回）', async () => {
    const cmdDir = join(dir, 'cli-timeout');
    mkdirSync(cmdDir, { recursive: true });
    const cmdPath = join(cmdDir, 'dsh-sleep.cmd');
    writeFileSync(cmdPath, '@echo off\r\nping -n 6 127.0.0.1 > nul\r\nexit /b 0\r\n', 'utf8');
    const start = Date.now();
    const res = await runDshPluginAdd({
      cliPath: cmdPath,
      tarPath: join(cmdDir, 'x.tar'),
      dshHome: dir,
      timeoutMs: 800,
    });
    expect(res.ok).toBe(false);
    expect(res.message).toContain('超时');
    expect(Date.now() - start).toBeLessThan(5000);
    // 树杀后进程句柄释放有毫秒级延迟，等一拍再让 afterEach 清理夹具目录
    await new Promise((resolve) => setTimeout(resolve, 800));
  });
});

// ── CLI 形态转换器 ─────────────────────────────────────────────────────────
describe('buildCliTarBuffer（市场 tar → package/ 前缀 + bundle 注入）', () => {
  it('家族转换回环：全条目前缀 + bundleDependencies 注入 + 内容字节一致', () => {
    const { packed } = buildPluginFixture('probe-cli-tar', '0.1.0', {
      siblings: ['probe-cli-tar-strategy'],
    });
    const entries = parseTarEntries(packed.tarBuffer);
    const { tarBuffer, siblingNames } = buildCliTarBuffer(entries);
    expect(siblingNames).toEqual(['probe-cli-tar-strategy']);
    const out = parseTarEntries(tarBuffer);
    expect(out[0]).toEqual({ path: 'package', type: 'dir' });
    // 原 tar 全部条目以 package/ 前缀出现；package.json 因 bundle 注入字节差异（单独断言），
    // 其余文件字节逐一相等
    const byPath = new Map(out.map((e) => [e.path, e]));
    for (const e of entries) {
      const converted = byPath.get(`package/${e.path}`);
      expect(converted, `package/${e.path}`).toBeDefined();
      if (e.type === 'file') {
        if (e.path !== 'package.json') expect(converted.data.equals(e.data)).toBe(true);
      } else expect(converted.type).toBe('dir');
    }
    // 主包 package.json 注入 bundleDependencies
    const pkg = JSON.parse(byPath.get('package/package.json').data.toString('utf8'));
    expect(pkg.bundleDependencies).toEqual(['probe-cli-tar-strategy']);
  });

  it('无关联包不注入 bundleDependencies', () => {
    const { packed } = buildPluginFixture('probe-cli-solo', '0.1.0');
    const { tarBuffer, siblingNames } = buildCliTarBuffer(parseTarEntries(packed.tarBuffer));
    expect(siblingNames).toEqual([]);
    const out = parseTarEntries(tarBuffer);
    const pkg = JSON.parse(
      out.find((e) => e.path === 'package/package.json').data.toString('utf8'),
    );
    expect('bundleDependencies' in pkg).toBe(false);
  });

  it('已声明 bundleDependencies 合并去重（保留既有在前）', () => {
    const { packed } = buildPluginFixture('probe-cli-merge', '0.1.0', {
      siblings: ['probe-cli-merge-strategy'],
      bundleDependencies: ['probe-cli-other', 'probe-cli-merge-strategy'],
    });
    const { tarBuffer } = buildCliTarBuffer(parseTarEntries(packed.tarBuffer));
    const out = parseTarEntries(tarBuffer);
    const pkg = JSON.parse(
      out.find((e) => e.path === 'package/package.json').data.toString('utf8'),
    );
    expect(pkg.bundleDependencies).toEqual(['probe-cli-other', 'probe-cli-merge-strategy']);
  });

  it('长路径转换回环（package/ 前缀 + ustar prefix 拆分仍可解析）', () => {
    const longSeg = 'd'.repeat(60);
    const { packed } = buildPluginFixture('probe-cli-long', '0.1.0', {
      deepPath: [longSeg, `${longSeg}2`, `${longSeg}3`],
    });
    const entries = parseTarEntries(packed.tarBuffer);
    const { tarBuffer } = buildCliTarBuffer(entries);
    const out = parseTarEntries(tarBuffer);
    const outPaths = new Set(out.map((e) => e.path));
    for (const e of entries) expect(outPaths.has(`package/${e.path}`)).toBe(true);
  });

  it('确定性：同输入两次转换字节一致', () => {
    const { packed } = buildPluginFixture('probe-cli-det', '0.1.0', {
      siblings: ['probe-cli-det-s'],
    });
    const entries = parseTarEntries(packed.tarBuffer);
    expect(
      Buffer.compare(buildCliTarBuffer(entries).tarBuffer, buildCliTarBuffer(entries).tarBuffer),
    ).toBe(0);
  });

  it('契约失败分支：空清单 / 缺根 package.json / 非法 JSON', () => {
    expect(() => buildCliTarBuffer([])).toThrow('清单为空');
    expect(() =>
      buildCliTarBuffer([{ path: 'lib/index.js', type: 'file', data: Buffer.from('x') }]),
    ).toThrow('缺根直属 package.json');
    expect(() =>
      buildCliTarBuffer([{ path: 'package.json', type: 'file', data: Buffer.from('not json') }]),
    ).toThrow('合法 JSON');
  });
});

// ── 插件事务（假执行器 + 真实暂存/读回）────────────────────────────────────
describe('applyPluginInstall（安装事务决策树）', () => {
  const entryOf = (packed, name, version, entryId = 'e1') => ({
    name,
    entryId,
    version,
    sha256: packed.sha256,
  });
  const stagedPath = (entryId = 'e1') => join(dir, '.market-cache', `${entryId}.tar`);
  const landedPkg = (name) =>
    join(dir, 'profiles', 'desktop', 'node_modules', ...name.split('/'), 'package.json');

  it('全新安装（家族整体落位）：installed + siblingPackages + 暂存为转换产物 + 契约形状', async () => {
    const { packed } = buildPluginFixture('probe-inst', '0.1.0', {
      siblings: ['probe-inst-strategy'],
    });
    const calls = [];
    const res = await applyPluginInstall(
      dir,
      entryOf(packed, 'probe-inst', '0.1.0'),
      packed.tarBuffer,
      {
        cliPath: '<fake-cli>',
        execAdd: makeFakeExecAdd(calls),
      },
    );
    expect(res.ok).toBe(true);
    expect(res.value).toEqual(
      expect.objectContaining({
        type: 'plugin',
        name: 'probe-inst',
        version: '0.1.0',
        result: 'installed',
        sha256: packed.sha256,
        sizeBytes: packed.tarBuffer.length,
        siblingPackages: ['probe-inst-strategy'],
        profile: 'desktop',
        loadEffectNote: expect.stringContaining('DeepSeek Harness'),
        restartCallout: expect.stringContaining('DeepSeek Harness'),
      }),
    );
    // 契约形状：暂存路径稳定命名 + cliPath/dshHome 透传
    expect(calls).toHaveLength(1);
    expect(calls[0].tarPath).toBe(stagedPath());
    expect(calls[0].cliPath).toBe('<fake-cli>');
    expect(calls[0].dshHome).toBe(dir);
    expect(calls[0].timeoutMs).toBeUndefined();
    // 暂存 tar = gzip(转换产物 ustar)：package/ 前缀 + bundle 注入
    const stagedOnDisk = readFileSync(stagedPath());
    expect(stagedOnDisk[0]).toBe(0x1f);
    expect(stagedOnDisk[1]).toBe(0x8b);
    const staged = parseTarEntries(gunzipSync(stagedOnDisk));
    expect(staged[0].path).toBe('package');
    expect(staged.every((e) => e.path === 'package' || e.path.startsWith('package/'))).toBe(true);
    const pkg = JSON.parse(
      staged.find((e) => e.path === 'package/package.json').data.toString('utf8'),
    );
    expect(pkg.bundleDependencies).toEqual(['probe-inst-strategy']);
    // 家族 bundled 落位（假执行器按官方通道布局物化）
    expect(
      existsSync(
        join(
          dir,
          'profiles',
          'desktop',
          'node_modules',
          'probe-inst',
          'node_modules',
          'probe-inst-strategy',
          'package.json',
        ),
      ),
    ).toBe(true);
  });

  it('升级 = 同路径重装新版：upgraded + previousVersion + 暂存路径不变', async () => {
    const v1 = buildPluginFixture('probe-up', '0.1.0');
    const v2 = buildPluginFixture('probe-up', '0.2.0');
    const calls = [];
    const exec = makeFakeExecAdd(calls);
    await applyPluginInstall(dir, entryOf(v1.packed, 'probe-up', '0.1.0'), v1.packed.tarBuffer, {
      cliPath: '<fake-cli>',
      execAdd: exec,
    });
    const res = await applyPluginInstall(
      dir,
      entryOf(v2.packed, 'probe-up', '0.2.0'),
      v2.packed.tarBuffer,
      {
        cliPath: '<fake-cli>',
        execAdd: exec,
      },
    );
    expect(res.ok).toBe(true);
    expect(res.value.result).toBe('upgraded');
    expect(res.value.previousVersion).toBe('0.1.0');
    expect(res.value.idempotent).toBeUndefined();
    expect(calls[0].tarPath).toBe(calls[1].tarPath);
    expect(calls[1].tarPath).toBe(stagedPath());
    expect(JSON.parse(readFileSync(landedPkg('probe-up'), 'utf8')).version).toBe('0.2.0');
  });

  it('同版本重装：reinstalled + idempotent（终态收敛语义）', async () => {
    const { packed } = buildPluginFixture('probe-idem', '0.1.0');
    const exec = makeFakeExecAdd([]);
    await applyPluginInstall(dir, entryOf(packed, 'probe-idem', '0.1.0'), packed.tarBuffer, {
      cliPath: '<fake-cli>',
      execAdd: exec,
    });
    const res = await applyPluginInstall(
      dir,
      entryOf(packed, 'probe-idem', '0.1.0'),
      packed.tarBuffer,
      {
        cliPath: '<fake-cli>',
        execAdd: exec,
      },
    );
    expect(res.ok).toBe(true);
    expect(res.value.result).toBe('reinstalled');
    expect(res.value.idempotent).toBe(true);
    expect(res.value.previousVersion).toBe('0.1.0');
  });

  it('CLI 失败：诚实失败透出 + node_modules 零改动 + 暂存保留', async () => {
    const { packed } = buildPluginFixture('probe-fail', '0.1.0');
    const calls = [];
    const res = await applyPluginInstall(
      dir,
      entryOf(packed, 'probe-fail', '0.1.0'),
      packed.tarBuffer,
      {
        cliPath: '<fake-cli>',
        execAdd: makeFakeExecAdd(calls, 'fail'),
      },
    );
    expect(res.ok).toBe(false);
    expect(res.message).toContain('退出码 1');
    expect(calls).toHaveLength(1);
    expect(existsSync(join(dir, 'profiles'))).toBe(false);
    // 暂存 tar 保留（重装物料，成功与失败均不删）
    expect(readFileSync(stagedPath()).length).toBeGreaterThan(0);
  });

  it('CLI 报成功但未落位：读回核验诚实失败（实际未落位）', async () => {
    const { packed } = buildPluginFixture('probe-noop', '0.1.0');
    const res = await applyPluginInstall(
      dir,
      entryOf(packed, 'probe-noop', '0.1.0'),
      packed.tarBuffer,
      {
        cliPath: '<fake-cli>',
        execAdd: makeFakeExecAdd([], 'noop'),
      },
    );
    expect(res.ok).toBe(false);
    expect(res.message).toContain('实际 未落位');
  });

  it('家族成员缺失：诚实失败并列名', async () => {
    const { packed } = buildPluginFixture('probe-miss', '0.1.0', {
      siblings: ['probe-miss-strategy'],
    });
    const res = await applyPluginInstall(
      dir,
      entryOf(packed, 'probe-miss', '0.1.0'),
      packed.tarBuffer,
      {
        cliPath: '<fake-cli>',
        execAdd: makeFakeExecAdd([], 'main-only'),
      },
    );
    expect(res.ok).toBe(false);
    expect(res.message).toContain('家族关联包未落位');
    expect(res.message).toContain('probe-miss-strategy');
  });

  it('tar 契约不符 + 指纹不符：零暂存零 CLI（破坏性步骤前中止）', async () => {
    const { packed } = buildPluginFixture('probe-contract', '0.1.0');
    // 主包名不符
    const nameCalls = [];
    const badName = await applyPluginInstall(
      dir,
      entryOf(packed, 'probe-other', '0.1.0'),
      packed.tarBuffer,
      { cliPath: '<fake-cli>', execAdd: makeFakeExecAdd(nameCalls) },
    );
    expect(badName.ok).toBe(false);
    expect(badName.message).toContain('主包名与目录条目不符');
    expect(nameCalls).toHaveLength(0);
    // 主包版本不符
    const verCalls = [];
    const badVersion = await applyPluginInstall(
      dir,
      entryOf(packed, 'probe-contract', '9.9.9'),
      packed.tarBuffer,
      { cliPath: '<fake-cli>', execAdd: makeFakeExecAdd(verCalls) },
    );
    expect(badVersion.ok).toBe(false);
    expect(badVersion.message).toContain('版本不符');
    expect(verCalls).toHaveLength(0);
    // 缺根直属 package.json（技能 tar 形态 = 无根 package.json 的市场条目）
    const skillDir = join(dir, 'seed-skill-probe');
    mkdirSync(skillDir, { recursive: true });
    writeFileSync(
      join(skillDir, 'SKILL.md'),
      '---\nname: skill-probe\ndescription: 契约探针\n---\n# x\n',
      'utf8',
    );
    const skillPacked = packSkillDir(skillDir);
    const skillCalls = [];
    const noPkg = await applyPluginInstall(
      dir,
      { name: 'skill-probe', entryId: 'e9', version: '1', sha256: skillPacked.sha256 },
      skillPacked.tarBuffer,
      { cliPath: '<fake-cli>', execAdd: makeFakeExecAdd(skillCalls) },
    );
    expect(noPkg.ok).toBe(false);
    expect(noPkg.message).toContain('缺根直属 package.json');
    expect(skillCalls).toHaveLength(0);
    // 指纹不符
    const shaCalls = [];
    const fingerprint = await applyPluginInstall(
      dir,
      { name: 'probe-contract', entryId: 'e1', version: '0.1.0', sha256: '0'.repeat(64) },
      packed.tarBuffer,
      { cliPath: '<fake-cli>', execAdd: makeFakeExecAdd(shaCalls) },
    );
    expect(fingerprint.ok).toBe(false);
    expect(fingerprint.message).toContain('指纹与服务端登记不一致');
    expect(shaCalls).toHaveLength(0);
    // 零暂存：四分支全部中止于落盘之前
    expect(existsSync(join(dir, '.market-cache'))).toBe(false);
  });

  it('entryId 路径形态与缺名守卫：中文失败（不触文件系统）', async () => {
    const { packed } = buildPluginFixture('probe-guard', '0.1.0');
    const calls = [];
    const evil = await applyPluginInstall(
      dir,
      { name: 'probe-guard', entryId: '../evil', version: '0.1.0', sha256: packed.sha256 },
      packed.tarBuffer,
      { cliPath: '<fake-cli>', execAdd: makeFakeExecAdd(calls) },
    );
    expect(evil.ok).toBe(false);
    expect(evil.message).toContain('id 形态异常');
    expect(calls).toHaveLength(0);
    const noName = await applyPluginInstall(
      dir,
      { name: '', entryId: 'e1', version: '0.1.0', sha256: packed.sha256 },
      packed.tarBuffer,
    );
    expect(noName.ok).toBe(false);
    expect(noName.message).toContain('包名缺失');
  });

  it('无注入且定位失败：官方 CLI 唯一通道的诚实中文失败（无裸 pnpm 回退）', async () => {
    const { packed } = buildPluginFixture('probe-noanchor', '0.1.0');
    const res = await applyPluginInstall(
      dir,
      entryOf(packed, 'probe-noanchor', '0.1.0'),
      packed.tarBuffer,
      {},
    );
    // 测试宿主（node）祖先层无 CLI 相对布局 → 定位失败；机器若碰巧命中则本例跳过断言
    if (res.ok) return;
    expect(res.message).toContain('官方 dsh 命令行未定位到');
    expect(res.message).not.toContain('企业桌面');
    expect(res.message).not.toContain('pnpm install');
  });

  it('onStage：CLI 启动事件一次 + 输出块按完整行转发（跨块半行 / CR 清理 / 空行不回调）', async () => {
    const { packed } = buildPluginFixture('probe-stage', '0.1.0');
    const events = [];
    const calls = [];
    const res = await applyPluginInstall(
      dir,
      entryOf(packed, 'probe-stage', '0.1.0'),
      packed.tarBuffer,
      {
        cliPath: '<fake-cli>',
        execAdd: makeFakeExecAdd(calls, 'full', [
          'Packages: +3\n',
          'Progress: reso',
          'lved 30, done\n\n',
          'Done in 1s\r\n',
        ]),
        onStage: (ev) => events.push({ ...ev }),
      },
    );
    expect(res.ok).toBe(true);
    expect(events).toEqual([
      { phase: 'install' },
      { phase: 'install', line: 'Packages: +3' },
      { phase: 'install', line: 'Progress: resolved 30, done' },
      { phase: 'install', line: 'Done in 1s' },
    ]);
    // onStage 存在时执行器收到 onOutput 接线（真/假执行器共用同一契约形状）
    expect(typeof calls[0].onOutput).toBe('function');
  });

  it('onStage 缺省：执行器零 onOutput 接线、零回调，结果形态不变', async () => {
    const { packed } = buildPluginFixture('probe-nostage', '0.1.0');
    const calls = [];
    const res = await applyPluginInstall(
      dir,
      entryOf(packed, 'probe-nostage', '0.1.0'),
      packed.tarBuffer,
      {
        cliPath: '<fake-cli>',
        execAdd: makeFakeExecAdd(calls, 'full', ['ignored output\n']),
      },
    );
    expect(res.ok).toBe(true);
    expect(res.value.result).toBe('installed');
    expect(calls[0].onOutput).toBeUndefined();
  });

  it('web profile：读回与假 CLI 落位在 profiles/web，execAdd 携带 profile', async () => {
    const { packed } = buildPluginFixture('probe-web-prof', '0.1.0');
    const calls = [];
    const res = await applyPluginInstall(
      dir,
      entryOf(packed, 'probe-web-prof', '0.1.0'),
      packed.tarBuffer,
      {
        profile: 'web',
        cliPath: '<fake-cli>',
        execAdd: makeFakeExecAdd(calls),
      },
    );
    expect(res.ok).toBe(true);
    expect(calls[0].profile).toBe('web');
    expect(
      existsSync(join(dir, 'profiles', 'web', 'node_modules', 'probe-web-prof', 'package.json')),
    ).toBe(true);
    expect(
      existsSync(
        join(dir, 'profiles', 'desktop', 'node_modules', 'probe-web-prof', 'package.json'),
      ),
    ).toBe(false);
  });

  it('非法 profile：零 CLI 调用', async () => {
    const { packed } = buildPluginFixture('probe-bad-prof', '0.1.0');
    const calls = [];
    const res = await applyPluginInstall(
      dir,
      entryOf(packed, 'probe-bad-prof', '0.1.0'),
      packed.tarBuffer,
      {
        profile: '..',
        cliPath: '<fake-cli>',
        execAdd: makeFakeExecAdd(calls),
      },
    );
    expect(res.ok).toBe(false);
    expect(calls.length).toBe(0);
  });
});

// ── 本机判定 ───────────────────────────────────────────────────────────────
describe('planPluginInstall（fresh / 已装两分支）', () => {
  it('未装 → fresh；已装 → market 携带 priorVersion 与 upgradable', () => {
    expect(planPluginInstall(dir, 'probe-plan', '0.2.0')).toEqual({ kind: 'fresh' });
    const pkgDir = join(dir, 'profiles', 'desktop', 'node_modules', 'probe-plan');
    mkdirSync(pkgDir, { recursive: true });
    writeFileSync(
      join(pkgDir, 'package.json'),
      JSON.stringify({ name: 'probe-plan', version: '0.1.0' }),
      'utf8',
    );
    expect(planPluginInstall(dir, 'probe-plan', '0.2.0')).toEqual({
      kind: 'market',
      priorVersion: '0.1.0',
      upgradable: true,
    });
    expect(planPluginInstall(dir, 'probe-plan', '0.1.0').upgradable).toBeUndefined();
  });

  it('本机新于目录：无 upgradable', () => {
    const pkgDir = join(dir, 'profiles', 'desktop', 'node_modules', 'ahead-plg');
    mkdirSync(pkgDir, { recursive: true });
    writeFileSync(
      join(pkgDir, 'package.json'),
      JSON.stringify({ name: 'ahead-plg', version: '0.5.56' }),
      'utf8',
    );
    const plan = planPluginInstall(dir, 'ahead-plg', '0.5.45');
    expect(plan).toEqual({ kind: 'market', priorVersion: '0.5.56', localAhead: true });
    expect(plan.upgradable).toBeUndefined();
  });

  it('web profile 读 profiles/web/node_modules', () => {
    const webDir = join(dir, 'profiles', 'web', 'node_modules', 'probe-plan-web');
    mkdirSync(webDir, { recursive: true });
    writeFileSync(
      join(webDir, 'package.json'),
      JSON.stringify({ name: 'probe-plan-web', version: '0.3.0' }),
      'utf8',
    );
    expect(planPluginInstall(dir, 'probe-plan-web', '0.4.0', 'web')).toEqual({
      kind: 'market',
      priorVersion: '0.3.0',
      upgradable: true,
    });
    expect(planPluginInstall(dir, 'probe-plan-web', '0.4.0', 'desktop')).toEqual({ kind: 'fresh' });
  });
});

// ── 工具壳插件面 ───────────────────────────────────────────────────────────
describe('plugin_install 工具壳（插件面断言）', () => {
  const tool = pluginInstallTool();

  it('description：官方 CLI / desktop 与 web 装载说明 / 耗时口径', () => {
    expect(tool.description).toContain('dsh plugin --profile');
    expect(tool.description).toContain('须完全退出并重启 DeepSeek Harness');
    expect(tool.description).toContain('云 home 进程重启后');
    expect(tool.description).toContain('耗时取决于依赖解析与下载');
    expect(tool.description).toContain('plugin_submit');
    expect(tool.description).toContain('不提供回退');
    expect(tool.description).not.toContain('诚实占位');
    expect(tool.description).not.toContain('当前发行物仅支持技能');
  });

  it('render：插件三态 + 家族关联包行 + 指纹行', () => {
    const installed = tool.output.render(
      {},
      {
        type: 'plugin',
        name: 'probe-r',
        version: '0.1.0',
        result: 'installed',
        siblingPackages: ['probe-r-strategy'],
        sha256: 'a'.repeat(64),
        sizeBytes: 10,
      },
    )[0].text;
    expect(installed).toContain('已安装：probe-r@v0.1.0');
    expect(installed).toContain('插件装载发生在桌面进程启动期');
    expect(installed).toContain('重启 DeepSeek Harness');
    expect(installed).toContain('家族关联包：probe-r-strategy');
    expect(installed).toContain('指纹：');

    const upgraded = tool.output.render(
      {},
      {
        type: 'plugin',
        name: 'probe-r',
        version: '0.2.0',
        result: 'upgraded',
        previousVersion: '0.1.0',
        sha256: 'a'.repeat(64),
        sizeBytes: 10,
      },
    )[0].text;
    expect(upgraded).toContain('已升级：probe-r@v0.1.0 → v0.2.0');
    expect(upgraded).toContain('重启 DeepSeek Harness');

    const reinstalled = tool.output.render(
      {},
      {
        type: 'plugin',
        name: 'probe-r',
        version: '0.2.0',
        result: 'reinstalled',
        previousVersion: '0.2.0',
        idempotent: true,
        sha256: 'a'.repeat(64),
        sizeBytes: 10,
      },
    )[0].text;
    expect(reinstalled).toContain('已重新安装');
    expect(reinstalled).toContain('幂等');
  });

  it('render：技能结果不受插件面影响（type 分发）', () => {
    const skillText = tool.output.render(
      {},
      {
        type: 'skill',
        name: 'a-skill',
        version: '1',
        result: 'installed',
        sha256: 'f'.repeat(64),
        sizeBytes: 1,
      },
    )[0].text;
    expect(skillText).toContain('热生效');
    expect(skillText).not.toContain('新会话生效');
  });
});
