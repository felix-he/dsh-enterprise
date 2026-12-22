// desktop-packages 构建管线纯函数单测（启动器构建期自烙版本）：哨兵替换语义
// （赋值处替换为版本字面量 / isLauncherSealed 比较处哨兵保留 / 未命中返回 null = fail-fast 判据）
// + 插件 onLoad 接线（命中本体替换、他路径放行）+ 缓存指纹纳入 launcherVersion（不同 revision
// 必须缓存失效，否则新 revision 误用旧 exe）+ GUI 资产注入键契约（与消费端 gui.ts 冻结一致）
// 与 host/web 资产面入指纹 + 资产源指纹重编判据（产物在位但源变/无指纹 → 重编，堵 stale 产物
// 被原样封包；指纹一致跳过保缓存）。真实 version.ts / gui.ts 参与契约耦合断言——客户端源码
// 形态漂移即红。SEA 全链（esbuild bundle + postject 注入 + 真机 exe）仍走真机自检
//（同 desktop-packages.test.ts 头注纪律）。
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Plugin } from 'esbuild';
import {
  applyLauncherVersionSentinel,
  assertCanRebuildHost,
  assertWindowsSeaHost,
  assetNeedsRebuild,
  computeInputsHash,
  flipPeSubsystemToGui,
  GUI_SEA_ASSETS,
  hashAssetSources,
  inlineLauncherVersionPlugin,
  resolveSeaHostBinary,
} from '../../src/desktop-packages/build.js';

const VERSION_TS = fileURLToPath(
  new URL('../../../client-shell/src/launcher/version.ts', import.meta.url),
);
const GUI_TS = fileURLToPath(new URL('../../../client-shell/src/launcher/gui.ts', import.meta.url));
const COOKIE_TS = fileURLToPath(
  new URL('../../../client-shell/src/desktop-auth-cookies.ts', import.meta.url),
);
const CLIENT_SHELL_DIR = fileURLToPath(new URL('../../../client-shell/', import.meta.url));
const require = createRequire(import.meta.url);

describe('applyLauncherVersionSentinel（哨兵替换语义）', () => {
  it('赋值处哨兵 → 版本 JSON 字面量；isLauncherSealed 比较处哨兵保留（sealed 构建翻转为 true）', () => {
    const source =
      "export const LAUNCHER_VERSION = '__LAUNCHER_VERSION__';\nexport const isLauncherSealed = LAUNCHER_VERSION !== '__LAUNCHER_VERSION__';\n";
    const patched = applyLauncherVersionSentinel(source, '0.2.1-rc.5-r3');
    expect(patched).not.toBeNull();
    expect(patched).toContain('export const LAUNCHER_VERSION = "0.2.1-rc.5-r3";');
    expect(patched).toContain(`!== '__LAUNCHER_VERSION__';`);
  });

  it('未命中（源码无哨兵字面量）→ null（插件 fail-fast 判据）', () => {
    expect(applyLauncherVersionSentinel('export const X = 1;', '1.0.0-r1')).toBeNull();
  });

  it('真实 version.ts：赋值替换为版本字面量且恰余一处哨兵（比较处）——客户端源码形态契约耦合', () => {
    const patched = applyLauncherVersionSentinel(readFileSync(VERSION_TS, 'utf8'), '0.2.1-rc.5-r2');
    expect(patched).not.toBeNull();
    expect(patched).toContain('export const LAUNCHER_VERSION = "0.2.1-rc.5-r2";');
    expect(patched!.split(`'__LAUNCHER_VERSION__'`).length - 1).toBe(1); // 仅 isLauncherSealed 比较处保留
  });
});

describe('inlineLauncherVersionPlugin（onLoad 接线）', () => {
  type OnLoadResult = { contents: string; loader: string } | undefined;
  type OnLoadCb = (args: { path: string }) => Promise<OnLoadResult>;

  function onLoadOf(plugin: Plugin): (path: string) => Promise<OnLoadResult> {
    let handler: OnLoadCb | null = null;
    plugin.setup({
      onLoad: (_filter: unknown, cb: OnLoadCb) => {
        handler = cb;
      },
    } as unknown as Parameters<Plugin['setup']>[0]);
    return (path: string) => handler!({ path });
  }

  it('命中 version.ts 本体 → 替换后内容（不落盘）；其他 version.ts 路径 → undefined 放行', async () => {
    const load = onLoadOf(inlineLauncherVersionPlugin('9.9.9-r9'));
    const hit = await load(VERSION_TS);
    expect(hit?.loader).toBe('ts');
    expect(hit?.contents).toContain('export const LAUNCHER_VERSION = "9.9.9-r9";');
    expect(hit?.contents).toContain(`'__LAUNCHER_VERSION__'`); // 比较处哨兵保留
    expect(await load('X:\\other\\pkg\\version.ts')).toBeUndefined();
  });
});

describe('computeInputsHash（缓存指纹纳入自烙版本）', () => {
  it('launcherVersion 不同 → 指纹不同（新 revision 缓存失效，不误用旧 exe）；同版本指纹稳定', async () => {
    const r1 = await computeInputsHash('0.2.1-rc.5-r1');
    const r2 = await computeInputsHash('0.2.1-rc.5-r2');
    expect(r1).not.toBe(r2);
    expect(await computeInputsHash('0.2.1-rc.5-r1')).toBe(r1);
  });
});

describe('computeInputsHash（GUI 资产面入指纹）', () => {
  it('host/ 与 web/ 下内容变更 → 指纹变；探针清理后复原（宿主或前端任何变更缓存失效）', async () => {
    const base = await computeInputsHash('0.2.1-rc.5-r1');
    for (const dir of ['host', 'web']) {
      // 探针落在资产面目录内（产物缺失的 fresh clone 亦成立——目录本身恒在），finally 必清理
      const probe = join(CLIENT_SHELL_DIR, dir, '.hash-probe.tmp');
      await writeFile(probe, 'probe');
      try {
        expect(await computeInputsHash('0.2.1-rc.5-r1')).not.toBe(base);
      } finally {
        await rm(probe, { force: true });
      }
    }
    expect(await computeInputsHash('0.2.1-rc.5-r1')).toBe(base);
  });
});

describe('assetNeedsRebuild（资产源指纹重编判据）', () => {
  it('产物缺失 → 必重编（无论指纹——fresh clone 补齐路径）', () => {
    expect(assetNeedsRebuild(false, null, 'abc')).toBe(true);
    expect(assetNeedsRebuild(false, 'abc', 'abc')).toBe(true);
  });

  it('产物在位 + 指纹一致 → 跳过（源未变不无谓重编，SEA 缓存语义保留）', () => {
    expect(assetNeedsRebuild(true, 'abc', 'abc')).toBe(false);
  });

  it('产物在位但指纹缺失（修复上线前的旧产物）或源指纹变化 → 重编（stale 产物不再被原样封包）', () => {
    expect(assetNeedsRebuild(true, null, 'abc')).toBe(true);
    expect(assetNeedsRebuild(true, 'old', 'new')).toBe(true);
  });
});

describe('hashAssetSources（源清单内容指纹）', () => {
  it('同内容稳定且与清单顺序无关（排序后哈希）；任一源内容变 → 指纹变', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-asset-fp-'));
    const a = join(dir, 'a.txt');
    const b = join(dir, 'b.txt');
    try {
      await writeFile(a, 'one');
      await writeFile(b, 'two');
      const fp = await hashAssetSources([a, b]);
      expect(await hashAssetSources([b, a])).toBe(fp); // 顺序无关
      await writeFile(b, 'two-changed');
      expect(await hashAssetSources([a, b])).not.toBe(fp); // 内容敏感
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('flipPeSubsystemToGui（launcher.exe 去控制台窗口）', () => {
  /** 最小 PE 镜像构造：MZ + e_lfanew(0x3C) + PE 签名 + COFF 头(20B) + Optional 头至 Subsystem */
  function fakePe(subsystem: number): Buffer {
    const buf = Buffer.alloc(0x100);
    buf.write('MZ', 0, 'latin1');
    buf.writeInt32LE(0x80, 0x3c);
    buf.write('PE\0\0', 0x80, 'latin1');
    buf.writeUInt16LE(subsystem, 0x80 + 4 + 20 + 68);
    return buf;
  }

  it('控制台子系统(3) → GUI(2)：长度不变、入参不变、恰两字节差异', () => {
    const exe = fakePe(3);
    const patched = flipPeSubsystemToGui(exe)!;
    expect(patched.length).toBe(exe.length);
    expect(exe.readUInt16LE(0x80 + 4 + 20 + 68)).toBe(3); // 入参不可变
    let diff = 0;
    for (let i = 0; i < exe.length; i++) if (patched[i] !== exe[i]) diff++;
    expect(diff).toBe(1); // 仅 Subsystem 低字节翻转（03 00 → 02 00，高字节同为 0）
    expect(patched.readUInt16LE(0x80 + 4 + 20 + 68)).toBe(2);
  });

  it('已为 GUI(2) → null（幂等不改写）', () => {
    expect(flipPeSubsystemToGui(fakePe(2))).toBeNull();
  });

  it('非 PE 镜像（无 MZ / 无 PE 签名 / 未知子系统）→ 抛错（构建链 fail-fast）', () => {
    const notMz = Buffer.alloc(0x100);
    expect(() => flipPeSubsystemToGui(notMz)).toThrow('非 MZ');
    expect(() => flipPeSubsystemToGui(fakePe(1 /* 驱动 */))).toThrow('未知子系统');
    const mz = fakePe(3);
    mz.write('XX\0\0', 0x80, 'latin1'); // MZ 在但 PE 签名被毁
    expect(() => flipPeSubsystemToGui(mz)).toThrow('无 PE 签名');
  });

  it.skipIf(process.platform !== 'win32')(
    '真实本机 node.exe（SEA exe 即其字节副本）→ 翻转后子系统为 2',
    () => {
      const node = readFileSync(process.execPath);
      const patched = flipPeSubsystemToGui(node);
      const result = patched ?? node; // 未来 Node 若改发 GUI 子系统：幂等 null 亦算通过
      const lfanew = result.readInt32LE(0x3c);
      expect(result.length).toBe(node.length);
      expect(result.readUInt16LE(lfanew + 4 + 20 + 68)).toBe(2);
    },
  );
});

describe('启动器 CJS bundle 可加载（esbuild 清空 import.meta.url）', () => {
  it('desktop-auth-cookies 打成与启动器相同的 CJS 后，模块求值不抛、路径函数可用', async () => {
    const esbuild = await import('esbuild');
    const dir = await mkdtemp(join(tmpdir(), 'dsh-cookie-bundle-'));
    try {
      const outfile = join(dir, 'desktop-auth-cookies.cjs');
      await esbuild.build({
        entryPoints: [COOKIE_TS],
        outfile,
        bundle: true,
        platform: 'node',
        format: 'cjs',
        target: `node${process.versions.node.split('.')[0]}`,
        logLevel: 'silent',
      });
      const loaded = require(outfile) as {
        desktopAuthCookieDatabasePath: (env: NodeJS.ProcessEnv) => string | undefined;
        clearStaleDesktopAuthCookies: (databasePath: string) => number;
      };
      expect(loaded.desktopAuthCookieDatabasePath({})).toBeUndefined();
      const databasePath = join(dir, 'Cookies');
      const { DatabaseSync } = require('node:sqlite') as {
        DatabaseSync: new (location: string) => { exec(sql: string): void; close(): void };
      };
      const db = new DatabaseSync(databasePath);
      db.exec('CREATE TABLE cookies (host_key TEXT NOT NULL, name TEXT NOT NULL)');
      db.close();
      expect(loaded.clearStaleDesktopAuthCookies(databasePath)).toBe(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('resolveSeaHostBinary（Linux 封装用的 Windows node 外壳）', () => {
  it('固定路径不存在时用当前进程', () => {
    expect(
      resolveSeaHostBinary({
        currentExecutable: 'C:\\node\\node.exe',
        seaNodeExeExists: false,
      }),
    ).toBe('C:\\node\\node.exe');
    expect(
      resolveSeaHostBinary({
        currentExecutable: '/usr/local/bin/node',
        seaNodeExeExists: false,
      }),
    ).toBe('/usr/local/bin/node');
  });

  it('固定路径存在时用该 PE 外壳', () => {
    expect(
      resolveSeaHostBinary({
        currentExecutable: '/usr/bin/node',
        seaNodeExePath: '/opt/win-node/node.exe',
        seaNodeExeExists: true,
      }),
    ).toBe('/opt/win-node/node.exe');
  });
});

describe('assertWindowsSeaHost（外壳必须是 PE）', () => {
  it('MZ 头通过', () => {
    const exe = Buffer.alloc(4);
    exe.writeUInt16LE(0x5a4d, 0);
    expect(() => assertWindowsSeaHost(exe, '/opt/win-node/node.exe')).not.toThrow();
  });

  it('非 MZ 失败并带上配置路径', () => {
    expect(() => assertWindowsSeaHost(Buffer.from([0x7f, 0x45, 0x4c, 0x46]), '/opt/node')).toThrow(
      '/opt/node',
    );
  });
});

describe('assertCanRebuildHost（非 Windows 不调用 csc）', () => {
  it('win32 放行', () => {
    expect(() => assertCanRebuildHost('win32')).not.toThrow();
  });

  it('其他平台失败并说明要在 Windows 上预编宿主', () => {
    expect(() => assertCanRebuildHost('linux')).toThrow('build.ps1');
  });
});

describe('GUI_SEA_ASSETS（sea-config assets 注入键契约）', () => {
  it('恰五键且与消费端 gui.ts SEA_GUI_ASSETS 一致（键契约冻结，漂移即红）', () => {
    const keys = Object.keys(GUI_SEA_ASSETS).sort();
    expect(keys).toEqual([
      'launcher-gui/Microsoft.Web.WebView2.Core.dll',
      'launcher-gui/Microsoft.Web.WebView2.WinForms.dll',
      'launcher-gui/WebView2Loader.dll',
      'launcher-gui/host.exe',
      'launcher-gui/index.html',
    ]);
    const guiSrc = readFileSync(GUI_TS, 'utf8');
    for (const key of keys) {
      expect(guiSrc).toContain(`'${key}'`); // 消费端按字面量列键（提取侧唯一事实源）
    }
  });

  it('源路径 = host/ 根运行时副本与 web/dist 单文件页（与 SEA 提取平铺布局同构）', () => {
    expect(GUI_SEA_ASSETS['launcher-gui/index.html']).toBe(
      join(CLIENT_SHELL_DIR, 'web', 'dist', 'index.html'),
    );
    expect(GUI_SEA_ASSETS['launcher-gui/host.exe']).toBe(
      join(CLIENT_SHELL_DIR, 'host', 'host.exe'),
    );
    expect(GUI_SEA_ASSETS['launcher-gui/Microsoft.Web.WebView2.Core.dll']).toBe(
      join(CLIENT_SHELL_DIR, 'host', 'Microsoft.Web.WebView2.Core.dll'),
    );
    expect(GUI_SEA_ASSETS['launcher-gui/Microsoft.Web.WebView2.WinForms.dll']).toBe(
      join(CLIENT_SHELL_DIR, 'host', 'Microsoft.Web.WebView2.WinForms.dll'),
    );
    expect(GUI_SEA_ASSETS['launcher-gui/WebView2Loader.dll']).toBe(
      join(CLIENT_SHELL_DIR, 'host', 'WebView2Loader.dll'),
    );
  });
});
