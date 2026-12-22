// 启动器检测测试：decide() 场景决策矩阵全分支 + fetchFeedLatest 定向解析（注入桩，不触网）
// + 本地读取器与 sync-state 往返（DSH_ENT_DIR 隔离 + 动态重载——HOME_DIR 在模块加载期固化）。
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { decide, fetchFeedLatest, type DetectSignals } from '../../src/launcher/detect.js';

// 企业 feed 夹具：与本服务端 renderFeedYml 生成的 stable.yml 逐字对齐（缩进 2、LF、
// files[].url 相对文件名；含 blockmap 伴生条目——exe 条目按 .exe 后缀甄别）
const SHA =
  '39POl5osl9PKMqrPXQA52dh/bCV0Z02vOV9cTjOJDHE6gsjwp5bv7lfgB3mVWAKspX7a/w1iTi+8Listdhq45g==';
const NIGHTLY_YML = [
  'version: 0.2.1-rc.5',
  'files:',
  '  - url: deepseek-harness-0.2.1-rc.5-win-x64.exe',
  `    sha512: ${SHA}`,
  '    size: 289408544',
  '  - url: deepseek-harness-0.2.1-rc.5-win-x64.exe.blockmap',
  `    sha512: ${SHA}`,
  '    size: 1024',
  'path: deepseek-harness-0.2.1-rc.5-win-x64.exe',
  `sha512: ${SHA}`,
  'size: 289408544',
  "releaseDate: '2026-10-29T14:04:01.198Z'",
  '',
].join('\n');

// fetch 桩：记录请求 URL，返回固定 yml 文本（status 可覆写）
function stubFetch(text: string, status = 200): { fetch: typeof fetch; urls: string[] } {
  const urls: string[] = [];
  const fetchStub: typeof fetch = async (input) => {
    urls.push(String(input));
    return new Response(text, { status });
  };
  return { fetch: fetchStub, urls };
}

describe('fetchFeedLatest（匿名企业 feed 定向解析）', () => {
  it('服务端渲染形态全量解析：version / exe 条目甄别 / sha512 / size', async () => {
    const { fetch: f, urls } = stubFetch(NIGHTLY_YML);
    const latest = await fetchFeedLatest('http://dsh.example.com', { fetch: f });
    expect(latest).toEqual({
      version: '0.2.1-rc.5',
      exeFile: 'deepseek-harness-0.2.1-rc.5-win-x64.exe',
      exeSha512: SHA,
      exeSize: 289408544,
    });
    // 匿名通道 URL 契约（serverUrl 尾斜杠规整）
    expect(urls).toEqual(['http://dsh.example.com/updates/feeds/win-x64/stable.yml']);
    expect(await fetchFeedLatest('http://dsh.example.com/', { fetch: f })).not.toBeNull();
  });

  it('exe 条目 size 缺失时回落顶层 size', async () => {
    const yml = [
      'version: 0.2.0',
      'files:',
      '  - url: app-0.2.0.exe',
      `    sha512: ${SHA}`,
      `sha512: ${SHA}`,
      'size: 100',
      '',
    ].join('\n');
    const latest = await fetchFeedLatest('http://x', { fetch: stubFetch(yml).fetch });
    expect(latest).toMatchObject({ version: '0.2.0', exeSize: 100 });
  });

  it('网络失败 / 非 2xx / 缺 version / 缺 sha512 → null（检测降级不抛错）', async () => {
    const boom: typeof fetch = async () => {
      throw new Error('fetch failed');
    };
    expect(await fetchFeedLatest('http://x', { fetch: boom })).toBeNull();
    expect(
      await fetchFeedLatest('http://x', { fetch: stubFetch('文件不存在', 404).fetch }),
    ).toBeNull();
    expect(
      await fetchFeedLatest('http://x', { fetch: stubFetch('files:\n  - url: a.exe\n').fetch }),
    ).toBeNull();
    expect(
      await fetchFeedLatest('http://x', {
        fetch: stubFetch('version: 0.2.0\nfiles:\n  - url: a.exe\n').fetch,
      }),
    ).toBeNull();
  });
});

// 稳态基线：本机 = 锚 = feed = ent 信号一致 → none；用例仅覆写差异项
const base: DetectSignals = {
  feedVersion: null,
  localDesktop: '0.2.1-rc.3',
  anchor: '0.2.1-rc.3',
  localRevision: 100,
  localArtifactVersion: '1',
  entRevision: 100,
  entArtifactVersion: '1',
  entArtifactDesktopVersion: '0.2.1-rc.3',
};
const input = (over: Partial<DetectSignals>): DetectSignals => ({ ...base, ...over });

describe('decide() 场景决策矩阵', () => {
  it('稳态（全信号一致）→ none', () => {
    expect(decide(base)).toEqual({ scenario: 'none' });
  });

  it('场景 A 纯内容更新：revision 变化且桌面版本兼容 → content', () => {
    expect(decide(input({ entRevision: 101 }))).toEqual({ scenario: 'content' });
    // 发行物版本单信号（revision 相同）同样判定
    expect(decide(input({ entArtifactVersion: '2' }))).toEqual({ scenario: 'content' });
    // ent 桌面版本信号缺失 = 无从证明不兼容 → 场景 A（sync 内 desktopVersion 强校验兜底）
    expect(decide(input({ entRevision: 101, entArtifactDesktopVersion: null }))).toEqual({
      scenario: 'content',
    });
  });

  it('场景 B 桌面新版：feed 超出本机（prerelease 语义 rc.5 > rc.3；无 prerelease > 有）→ desktop', () => {
    expect(decide(input({ feedVersion: '0.2.1-rc.5' }))).toEqual({ scenario: 'desktop' });
    expect(decide(input({ feedVersion: '0.2.1' }))).toEqual({ scenario: 'desktop' });
    // feed 不高于本机（相等 / 更低）→ 不进场景 B
    expect(decide(input({ feedVersion: '0.2.1-rc.3' }))).toEqual({ scenario: 'none' });
    expect(decide(input({ feedVersion: '0.2.0' }))).toEqual({ scenario: 'none' });
  });

  it('feed 不可达（null）→ 无桌面场景信号（检测降级，稳态 none）', () => {
    expect(decide(input({ feedVersion: null }))).toEqual({ scenario: 'none' });
  });

  it('补齐态：本机桌面超出本地锚（只升桌面未 sync）→ completion，优先于一切', () => {
    expect(
      decide(
        input({
          anchor: '0.2.0',
          localDesktop: '0.2.1-rc.5',
          entArtifactDesktopVersion: '0.2.1-rc.5',
        }),
      ),
    ).toEqual({
      scenario: 'completion',
      completable: true,
    });
    // ent 信号不可得 → completable null
    expect(
      decide(
        input({ anchor: '0.2.0', localDesktop: '0.2.1-rc.5', entArtifactDesktopVersion: null }),
      ),
    ).toEqual({
      scenario: 'completion',
      completable: null,
    });
    // 新发行物仍不适配本机已升桌面 → completable false（管理员态指引）
    expect(
      decide(
        input({ anchor: '0.2.0', localDesktop: '0.2.1-rc.5', entArtifactDesktopVersion: '0.2.2' }),
      ),
    ).toEqual({
      scenario: 'completion',
      completable: false,
    });
    // 优先级：feed 有更新桌面也先补齐（版本锚阻断强制补齐，"只升桌面"是暂态）
    expect(
      decide(
        input({
          anchor: '0.2.0',
          localDesktop: '0.2.1',
          feedVersion: '0.2.2',
          entArtifactDesktopVersion: '0.2.1',
        }),
      ),
    ).toEqual({
      scenario: 'completion',
      completable: true,
    });
    // 锚与本机持平 → 非补齐态
    expect(decide(input({ anchor: '0.2.1-rc.3' }))).toEqual({ scenario: 'none' });
  });

  it('内容锁定：新内容要求更高桌面版本且 feed 无更新桌面 → locked（单线供给，不执行 sync）', () => {
    expect(decide(input({ entRevision: 101, entArtifactDesktopVersion: '0.2.2' }))).toEqual({
      scenario: 'locked',
    });
    // feed 同步有更新桌面 → 场景 B 优先（升桌面即解锁）
    expect(
      decide(input({ entRevision: 101, entArtifactDesktopVersion: '0.2.2', feedVersion: '0.2.2' })),
    ).toEqual({
      scenario: 'desktop',
    });
  });

  it('首启基线：本地无 sync-state（localRevision=null）→ none（不误报内容更新）', () => {
    expect(
      decide(
        input({
          localRevision: null,
          localArtifactVersion: null,
          entRevision: 500,
          entArtifactVersion: '9',
        }),
      ),
    ).toEqual({
      scenario: 'none',
    });
  });

  it('检测全失败（信号全 null）→ none', () => {
    expect(
      decide({
        feedVersion: null,
        localDesktop: null,
        anchor: null,
        localRevision: null,
        localArtifactVersion: null,
        entRevision: null,
        entArtifactVersion: null,
        entArtifactDesktopVersion: null,
      }),
    ).toEqual({ scenario: 'none' });
  });

  it('本机桌面版本不可读：无从证明不兼容 → 内容变化判场景 A（sync 强校验兜底）', () => {
    expect(
      decide(
        input({
          localDesktop: null,
          anchor: null,
          entRevision: 101,
          entArtifactDesktopVersion: '0.2.2',
        }),
      ),
    ).toEqual({
      scenario: 'content',
    });
  });
});

// ── 本地读取器 + sync-state 往返（HOME_DIR 隔离）──
// config.ts 的 HOME_DIR 在模块加载期由 DSH_ENT_DIR 固化——设置环境变量后 vi.resetModules()
// 动态重载，取隔离实例（不触真实 ~/.dsh-enterprise；与 verify:artifact-sync 的 DSH_ENT_DIR 隔离同思路）
let shellDir: string | undefined;

async function loadIsolated() {
  shellDir = mkdtempSync(join(tmpdir(), 'dsh-detect-test-'));
  mkdirSync(join(shellDir, 'home'), { recursive: true }); // HOME_DIR 预建（sync 物化后的常态）
  process.env.DSH_ENT_DIR = shellDir;
  vi.resetModules();
  return import('../../src/launcher/detect.js');
}

afterEach(() => {
  if (shellDir) rmSync(shellDir, { recursive: true, force: true });
  shellDir = undefined;
  delete process.env.DSH_ENT_DIR;
  vi.resetModules();
});

describe('本地读取器与 sync-state（DSH_ENT_DIR 隔离）', () => {
  it('sync-state 往返：writeSyncState（runSync 成功后同一写入口）→ readSyncState 原样读回', async () => {
    const detect = await loadIsolated();
    const sync = await import('../../src/sync/command.js');
    const state = {
      revision: 1234567890,
      artifactId: 'art-1',
      artifactVersion: '3.2.1',
      syncedAt: '2026-10-31T00:00:00.000Z',
    };
    sync.writeSyncState(state);
    expect(sync.readSyncState()).toEqual(state);
    expect(detect.readSyncState()).toEqual(state); // detect 再导出同一隔离实例
  });

  it('readSyncState 降级：缺失 / 坏 JSON / 字段类型不符 → null', async () => {
    await loadIsolated();
    const sync = await import('../../src/sync/command.js');
    expect(sync.readSyncState()).toBeNull();
    const path = join(shellDir!, 'home', 'sync-state.json');
    writeFileSync(path, '{not json', 'utf8');
    expect(sync.readSyncState()).toBeNull();
    writeFileSync(
      path,
      '{"revision":"100","artifactId":"a","artifactVersion":"1","syncedAt":"t"}',
      'utf8',
    );
    expect(sync.readSyncState()).toBeNull();
  });

  it('readLocalAnchor：锚存在取 desktopVersion；未锁版本 / 缺失 → null', async () => {
    const detect = await loadIsolated();
    const anchorPath = join(shellDir!, 'home', 'build-manifest.json');
    writeFileSync(anchorPath, JSON.stringify({ desktopVersion: '0.2.1-rc.5' }), 'utf8');
    expect(detect.readLocalAnchor()).toBe('0.2.1-rc.5');
    writeFileSync(anchorPath, JSON.stringify({ desktopVersion: null }), 'utf8');
    expect(detect.readLocalAnchor()).toBeNull();
    rmSync(anchorPath, { force: true });
    expect(detect.readLocalAnchor()).toBeNull();
  });

  it('readLocalDesktopVersion：runtime.json desktopVersion；缺失 / 坏格式 → null', async () => {
    const detect = await loadIsolated();
    const runtimePath = join(shellDir!, 'runtime.json');
    const cfg = { serverUrl: 'http://x', desktopExePath: 'x', desktopRuntimeJson: runtimePath };
    writeFileSync(runtimePath, JSON.stringify({ desktopVersion: '0.2.1-rc.3' }), 'utf8');
    expect(detect.readLocalDesktopVersion(cfg)).toBe('0.2.1-rc.3');
    writeFileSync(runtimePath, '{bad', 'utf8');
    expect(detect.readLocalDesktopVersion(cfg)).toBeNull();
    expect(
      detect.readLocalDesktopVersion({ ...cfg, desktopRuntimeJson: join(shellDir!, 'none.json') }),
    ).toBeNull();
  });
});
