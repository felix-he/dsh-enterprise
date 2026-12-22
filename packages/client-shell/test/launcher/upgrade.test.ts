// 启动器分步升级编排测试：orchestrate 决策分支全矩阵（桩 GUI + 桩 deps——不弹窗不触网）
// + upgradeDesktop 下载校验/安装断言（桩 fetch/exec + 隔离 tmpDir）+ GUI 协议新消息往返。
// GUI 渲染本体（host.exe + web 前端）由真机验证覆盖。
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Entitlement } from '../../src/api.js';
import type { SetupExecutor } from '../../src/installer/orchestrate.js';
import type { FeedLatest } from '../../src/launcher/detect.js';
import { stepIndex, type StepId, type FlowResult } from '../../src/launcher/flow.js';
import { parseEventLine, serializeAsciiLine, type GuiCommand } from '../../src/launcher/gui.js';
import {
  GuiDialogs,
  manualCheck,
  orchestrate,
  runFlowStage,
  runUpgradeStage,
  upgradeDesktop,
  type GuiDialogPort,
  type ManualCheckDeps,
  type OrchestrateDeps,
  type PromptRequest,
} from '../../src/launcher/upgrade.js';

// ── 桩 GUI：记录全部下发命令；prompt 应答按剧本队列出队（默认拒绝）──
function fakeGui(answers: boolean[] = []) {
  const commands: GuiCommand[] = [];
  const prompts: PromptRequest[] = [];
  const notices: string[] = [];
  const queue = [...answers];
  const gui: GuiDialogPort = {
    send: (cmd) => commands.push(cmd),
    prompt: async (req) => {
      prompts.push(req);
      return queue.length > 0 ? queue.shift()! : false;
    },
    notice: async (message) => {
      notices.push(message);
    },
  };
  const of = (type: GuiCommand['type']) => commands.filter((c) => c.type === type);
  return { gui, commands, prompts, notices, of };
}

// ── 桩 deps：信号按 state 预置（decide() 输入面）；runFlow/upgradeDesktop 记录调用 ──
interface DepState {
  feedLatest: FeedLatest | null;
  localDesktop: string | null;
  anchor: string | null;
  syncState: {
    revision: number;
    artifactId: string;
    artifactVersion: string;
    syncedAt: string;
  } | null;
  ent: { revision: number; artifactVersion: string; artifactDesktopVersion: string | null } | null;
  flowFroms: StepId[];
  flowResult: FlowResult;
  upgrades: FeedLatest[];
  upgradeError: Error | null;
  modelProfileSyncs: number;
}

function entFixture(over: {
  revision?: number;
  artifactVersion?: string;
  artifactDesktopVersion?: string | null;
}): Entitlement {
  return {
    format: 'dsh-enterprise-entitlement',
    specVersion: 1,
    revision: over.revision ?? 100,
    issuedAt: '2026-10-31T00:00:00.000Z',
    userId: 'u1',
    artifact: {
      artifactId: 'art-1',
      version: over.artifactVersion ?? '1',
      manifestSha256: 'x',
      downloadUrl: `/api/artifacts/art-1/${over.artifactVersion ?? '1'}/download`,
      desktopVersion: over.artifactDesktopVersion ?? null,
    },
    signingPublicKey: 'PEM',
    presets: [],
    copies: [],
    kb: {
      retrievalEndpoint: '/api/kb/vaults',
      credentialRef: 'POST /api/kb/credentials',
      toolPatch: { endpoint: '/api/kb/vaults', vaults: [] },
    },
  };
}

function stubDeps(state: Partial<DepState> = {}): { deps: OrchestrateDeps; s: DepState } {
  const s: DepState = {
    feedLatest: null,
    localDesktop: '0.2.1-rc.3',
    anchor: '0.2.1-rc.3',
    syncState: {
      revision: 100,
      artifactId: 'art-1',
      artifactVersion: '1',
      syncedAt: '2026-10-31T00:00:00.000Z',
    },
    ent: { revision: 100, artifactVersion: '1', artifactDesktopVersion: '0.2.1-rc.3' },
    flowFroms: [],
    flowResult: { ok: true },
    upgrades: [],
    upgradeError: null,
    modelProfileSyncs: 0,
    ...state,
  };
  const deps: OrchestrateDeps = {
    fetchFeedLatest: async () => s.feedLatest,
    readLocalDesktopVersion: () => s.localDesktop,
    readLocalAnchor: () => s.anchor,
    readSyncState: () => s.syncState,
    fetchEntitlement: async () => {
      if (!s.ent) throw new Error('entitlement 不可达');
      return entFixture(s.ent);
    },
    syncModelProfile: async () => {
      s.modelProfileSyncs += 1;
    },
    runFlow: async (from) => {
      s.flowFroms.push(from);
      return s.flowResult;
    },
    upgradeDesktop: async (feedLatest, onProgress) => {
      s.upgrades.push(feedLatest);
      if (s.upgradeError) throw s.upgradeError;
      onProgress({ phase: 'install', message: '正在安装新版本桌面…' });
    },
  };
  return { deps, s };
}

const FEED: FeedLatest = {
  version: '0.2.1-rc.5',
  exeFile: 'deepseek-harness-0.2.1-rc.5-win-x64.exe',
  exeSha512: 'AAA=',
  exeSize: 289408544,
};

describe('orchestrate 决策分支矩阵', () => {
  it('补齐态可补齐：专属指引文案 → runFlow from sync（无提示无 notice）', async () => {
    const g = fakeGui();
    const { deps } = stubDeps({
      anchor: '0.2.0',
      localDesktop: '0.2.1-rc.5',
      ent: { revision: 100, artifactVersion: '1', artifactDesktopVersion: '0.2.1-rc.5' },
    });
    const result = await orchestrate(g.gui, deps);
    expect(result).toEqual({ kind: 'launched' });
    expect(
      g
        .of('progress')
        .some((c) => c.type === 'progress' && c.message.includes('正在同步企业装配包')),
    ).toBe(true);
    expect(g.of('prompt')).toEqual([]);
    expect(g.notices).toEqual([]);
  });

  it('补齐态可补齐：进入的 runFlow 步 = sync（flowFroms 断言）', async () => {
    const g = fakeGui();
    const { deps, s } = stubDeps({
      anchor: '0.2.0',
      localDesktop: '0.2.1-rc.5',
      ent: { revision: 100, artifactVersion: '1', artifactDesktopVersion: '0.2.1-rc.5' },
    });
    await orchestrate(g.gui, deps);
    expect(s.flowFroms).toEqual(['sync']);
    expect(s.upgrades).toEqual([]);
  });

  it('补齐态仍不适配（管理员态）：错误面板含 需X/本机Y/联系管理员，重试=检测；不进 sync 不升级', async () => {
    const g = fakeGui();
    const { deps, s } = stubDeps({
      anchor: '0.2.0',
      localDesktop: '0.2.1-rc.5',
      ent: { revision: 100, artifactVersion: '1', artifactDesktopVersion: '0.2.2' },
    });
    const result = await orchestrate(g.gui, deps);
    expect(result).toEqual({ kind: 'failed', retry: { kind: 'detection' } });
    const errors = g.of('error');
    expect(errors).toHaveLength(1);
    const msg = errors[0]!.type === 'error' ? errors[0].message : '';
    expect(msg).toContain('0.2.2'); // 需
    expect(msg).toContain('0.2.1-rc.5'); // 本机
    expect(msg).toContain('联系管理员');
    expect(msg).toContain('重 试');
    expect(s.flowFroms).toEqual([]);
    expect(s.upgrades).toEqual([]);
  });

  it('补齐态信号不可得：错误面板 + 重试=检测；不进 sync', async () => {
    const g = fakeGui();
    const { deps, s } = stubDeps({ anchor: '0.2.0', localDesktop: '0.2.1-rc.5', ent: null });
    const result = await orchestrate(g.gui, deps);
    expect(result).toEqual({ kind: 'failed', retry: { kind: 'detection' } });
    expect(g.of('error')).toHaveLength(1);
    const e = g.of('error')[0]!;
    expect(e.type === 'error' && e.message).toContain('无法连接企业服务器');
    expect(s.flowFroms).toEqual([]);
  });

  it('场景 B 两段全接受：desktop-upgrade 提示 → 升级 → completion-sync 提示 → runFlow from sync', async () => {
    const g = fakeGui([true, true]);
    const { deps, s } = stubDeps({ feedLatest: FEED });
    const result = await orchestrate(g.gui, deps);
    expect(result).toEqual({ kind: 'launched' });
    expect(g.prompts.map((p) => p.promptKind)).toEqual(['desktop-upgrade', 'completion-sync']);
    expect(g.prompts[0]!.message).toContain('0.2.1-rc.5');
    expect(g.prompts[0]!.message).toContain('0.2.1-rc.3');
    expect(g.prompts[1]!.message).toContain('现在同步企业装配包');
    expect(s.upgrades).toEqual([FEED]);
    expect(g.of('upgrade-progress')).toHaveLength(1); // 升级进度转发
    expect(s.flowFroms).toEqual(['sync']);
    const upgradeAt = g.commands.findIndex((c) => c.type === 'upgrade-progress');
    const checkDoneAt = g.commands.findIndex(
      (c) => c.type === 'progress' && c.stepIndex === stepIndex('check') && c.state === 'done',
    );
    expect(checkDoneAt).toBeGreaterThan(upgradeAt);
  });

  it('场景 B 第二段拒绝：升级已完成但不 sync → exited（中途退出态）', async () => {
    const g = fakeGui([true, false]);
    const { deps, s } = stubDeps({ feedLatest: FEED });
    const result = await orchestrate(g.gui, deps);
    expect(result).toEqual({ kind: 'exited' });
    expect(s.upgrades).toEqual([FEED]);
    expect(s.flowFroms).toEqual([]); // 未 sync——下次启动强制补齐
  });

  it('场景 B 第一段拒绝（无内容变化）：notice 已跳过本次升级 → annex + 预标跳过', async () => {
    const g = fakeGui([false]);
    const { deps, s } = stubDeps({ feedLatest: FEED });
    const result = await orchestrate(g.gui, deps);
    expect(result).toEqual({ kind: 'launched' });
    expect(g.notices).toEqual(['已跳过本次升级。']);
    expect(s.upgrades).toEqual([]);
    expect(s.flowFroms).toEqual(['annex']);
    expect(
      g
        .of('progress')
        .some(
          (c) =>
            c.type === 'progress' &&
            c.stepIndex === stepIndex('sync') &&
            c.state === 'done' &&
            c.message.includes('已跳过同步'),
        ),
    ).toBe(true);
  });

  it('场景 B 第一段拒绝（有内容变化）：单线供给文案 升级后可获取新内容 → annex', async () => {
    const g = fakeGui([false]);
    const { deps, s } = stubDeps({
      feedLatest: FEED,
      ent: { revision: 101, artifactVersion: '1', artifactDesktopVersion: '0.2.1-rc.3' },
    });
    await orchestrate(g.gui, deps);
    expect(g.notices).toEqual(['已保持当前桌面版本。升级桌面后才能同步新的企业装配包。']);
    expect(s.flowFroms).toEqual(['annex']);
  });

  it('场景 B 升级失败：错误面板 + 重试=升级段（带 feedLatest）；无第二段提示', async () => {
    const g = fakeGui([true]);
    const { deps, s } = stubDeps({
      feedLatest: FEED,
      upgradeError: new Error('下载内容校验失败，已取消本次升级，请重试。'),
    });
    const result = await orchestrate(g.gui, deps);
    expect(result).toEqual({ kind: 'failed', retry: { kind: 'upgrade', feedLatest: FEED } });
    expect(g.of('error')).toHaveLength(1);
    const e = g.of('error')[0]!;
    expect(e.type === 'error' && e.message).toContain('桌面升级失败');
    expect(e.type === 'error' && e.message).toContain('下载内容校验失败');
    expect(g.prompts.map((p) => p.promptKind)).toEqual(['desktop-upgrade']); // 未进第二段
    expect(s.flowFroms).toEqual([]);
  });

  it('场景 A 接受：content-sync 提示 → runFlow from sync', async () => {
    const g = fakeGui([true]);
    const { deps, s } = stubDeps({
      ent: { revision: 101, artifactVersion: '1', artifactDesktopVersion: '0.2.1-rc.3' },
    });
    const result = await orchestrate(g.gui, deps);
    expect(result).toEqual({ kind: 'launched' });
    expect(g.prompts.map((p) => p.promptKind)).toEqual(['content-sync']);
    expect(s.flowFroms).toEqual(['sync']);
  });

  it('场景 A 拒绝：notice 升级后可获取新内容 → annex + 预标跳过', async () => {
    const g = fakeGui([false]);
    const { deps, s } = stubDeps({
      ent: { revision: 101, artifactVersion: '1', artifactDesktopVersion: '0.2.1-rc.3' },
    });
    const result = await orchestrate(g.gui, deps);
    expect(result).toEqual({ kind: 'launched' });
    expect(g.notices).toEqual(['已保持当前企业装配包。']);
    expect(s.flowFroms).toEqual(['annex']);
    expect(
      g
        .of('progress')
        .some(
          (c) =>
            c.type === 'progress' &&
            c.stepIndex === stepIndex('sync') &&
            c.state === 'done' &&
            c.message.includes('已跳过同步'),
        ),
    ).toBe(true);
  });

  it('内容锁定（单线供给）：notice 新内容需升级桌面后可用 → annex；绝不 sync', async () => {
    const g = fakeGui();
    const { deps, s } = stubDeps({
      ent: { revision: 101, artifactVersion: '1', artifactDesktopVersion: '0.2.2' },
    });
    const result = await orchestrate(g.gui, deps);
    expect(result).toEqual({ kind: 'launched' });
    expect(g.notices).toEqual(['新的企业装配包需要先升级桌面。']);
    expect(s.flowFroms).toEqual(['annex']);
    expect(s.flowFroms).not.toContain('sync');
    expect(g.prompts).toEqual([]);
  });

  it('无更新·基线缺失（首启/基线升级）：静默全量 sync，不预标跳过', async () => {
    const g = fakeGui();
    const { deps, s } = stubDeps({ anchor: null });
    const result = await orchestrate(g.gui, deps);
    expect(result).toEqual({ kind: 'launched' });
    expect(s.flowFroms).toEqual(['sync']);
    expect(
      g.of('progress').some((c) => c.type === 'progress' && c.message.includes('跳过同步')),
    ).toBe(false);
    expect(g.prompts).toEqual([]);
    expect(g.notices).toEqual([]);
  });

  it('无更新·稳态：预标 sync 行 已是最新跳过同步 → annex，并仍落盘模型', async () => {
    const g = fakeGui();
    const { deps, s } = stubDeps();
    const result = await orchestrate(g.gui, deps);
    expect(result).toEqual({ kind: 'launched' });
    expect(s.flowFroms).toEqual(['annex']);
    expect(s.modelProfileSyncs).toBe(1);
    expect(g.of('progress')).toContainEqual({
      type: 'progress',
      stepIndex: stepIndex('sync'),
      state: 'done',
      message: '已是最新，跳过同步',
    });
    expect(g.of('progress')).toContainEqual({
      type: 'progress',
      stepIndex: stepIndex('model'),
      state: 'running',
      message: '正在同步模型配置…',
    });
  });

  it('检测首条进度：正在检查企业更新（check 行 running）', async () => {
    const g = fakeGui();
    const { deps } = stubDeps();
    await orchestrate(g.gui, deps);
    expect(g.commands[0]).toEqual({
      type: 'progress',
      stepIndex: stepIndex('check'),
      state: 'running',
      message: '正在检查企业更新…',
    });
  });
});

describe('runFlowStage / runUpgradeStage', () => {
  it('from=annex：跳过整包 sync 时仍调用模型落盘', async () => {
    const g = fakeGui();
    const { deps, s } = stubDeps();
    await runFlowStage(g.gui, deps, 'annex', { syncSkipMessage: '已是最新，跳过同步' });
    expect(s.modelProfileSyncs).toBe(1);
    expect(s.flowFroms).toEqual(['annex']);
  });

  it('from=sync：不在 annex 入口重复落盘模型', async () => {
    const g = fakeGui();
    const { deps, s } = stubDeps();
    await runFlowStage(g.gui, deps, 'sync');
    expect(s.modelProfileSyncs).toBe(0);
  });

  it('flow 失败：错误面板 + 重试游标 from=失败步', async () => {
    const g = fakeGui();
    const { deps } = stubDeps({
      flowResult: {
        ok: false,
        failedStep: 'guard',
        failedStepIndex: 3,
        error: '版本不匹配指引',
        guard: { expected: '0.2.2', actual: '0.2.1-rc.3' },
      },
    });
    const result = await runFlowStage(g.gui, deps, 'sync');
    expect(result).toEqual({ kind: 'failed', retry: { kind: 'flow', from: 'guard' } });
    expect(g.of('error')).toEqual([{ type: 'error', stepIndex: 3, message: '版本不匹配指引' }]);
  });

  it('会话失效：回登录框，不提供编排重试', async () => {
    const g = fakeGui();
    const { deps } = stubDeps({
      flowResult: {
        ok: false,
        failedStep: 'sync',
        failedStepIndex: stepIndex('sync'),
        error: '登录会话已失效，请重新登录。',
        guard: null,
      },
    });
    const result = await runFlowStage(g.gui, deps, 'sync');
    expect(result).toEqual({ kind: 'failed', retry: null });
    expect(g.of('login-error')).toEqual([
      { type: 'login-error', message: '登录会话已失效，请重新登录。' },
    ]);
    expect(g.of('error')).toEqual([]);
  });

  it('升级段重试入口：runUpgradeStage(feedLatest) 独立可重入（幂等语义）', async () => {
    const g = fakeGui([true]); // 第二段接受
    const { deps, s } = stubDeps({ feedLatest: FEED });
    const result = await runUpgradeStage(g.gui, deps, FEED);
    expect(result).toEqual({ kind: 'launched' });
    expect(s.upgrades).toEqual([FEED]);
    expect(s.flowFroms).toEqual(['sync']);
  });
});

// ── manualCheck（登录窗手动检查——匿名子集检测，桩 GUI + 桩 deps）──
describe('manualCheck 手动检查更新', () => {
  interface ManualState {
    feedLatest: FeedLatest | null;
    localDesktop: string | null;
    upgrades: FeedLatest[];
    upgradeError: Error | null;
  }

  function stubManualDeps(state: Partial<ManualState> = {}): {
    deps: ManualCheckDeps;
    s: ManualState;
  } {
    const s: ManualState = {
      feedLatest: null,
      localDesktop: '0.2.1-rc.3',
      upgrades: [],
      upgradeError: null,
      ...state,
    };
    const deps: ManualCheckDeps = {
      fetchFeedLatest: async () => s.feedLatest,
      readLocalDesktopVersion: () => s.localDesktop,
      upgradeDesktop: async (feedLatest, onProgress) => {
        s.upgrades.push(feedLatest);
        if (s.upgradeError) throw s.upgradeError;
        onProgress({ phase: 'download', percent: 50, message: '正在下载新版本桌面（50%）…' });
        onProgress({ phase: 'install', message: '正在安装新版本桌面…' });
      },
    };
    return { deps, s };
  }

  it('无更新·feed 不可达：notice 引导登录 + check-update-done；无提示无升级', async () => {
    const g = fakeGui();
    const { deps, s } = stubManualDeps({ feedLatest: null });
    await manualCheck(g.gui, deps);
    expect(g.notices).toEqual(['桌面已是最新版本；登录后将自动检查企业装配包更新。']);
    expect(g.of('check-update-done')).toEqual([
      { type: 'check-update-done', message: '已检查更新' },
    ]);
    expect(g.prompts).toEqual([]);
    expect(s.upgrades).toEqual([]);
  });

  it('无更新·本机桌面版本不可读：同无更新路径（无从判定 → 引导登录）', async () => {
    const g = fakeGui();
    const { deps } = stubManualDeps({ feedLatest: FEED, localDesktop: null });
    await manualCheck(g.gui, deps);
    expect(g.notices).toEqual(['桌面已是最新版本；登录后将自动检查企业装配包更新。']);
    expect(g.of('check-update-done')).toEqual([
      { type: 'check-update-done', message: '已检查更新' },
    ]);
    expect(g.prompts).toEqual([]);
  });

  it('无更新·feed 版本不高于本机（相等/更低）：不进升级提示', async () => {
    for (const version of ['0.2.1-rc.3', '0.2.1-rc.1']) {
      const g = fakeGui();
      const { deps, s } = stubManualDeps({ feedLatest: { ...FEED, version } });
      await manualCheck(g.gui, deps);
      expect(g.prompts).toEqual([]);
      expect(s.upgrades).toEqual([]);
      expect(g.of('check-update-done')).toEqual([
        { type: 'check-update-done', message: '已检查更新' },
      ]);
    }
  });

  it('场景 B 拒绝：desktop-upgrade 提示（文案对齐 orchestrate 第一段）→ notice 已保持当前版本 → check-update-done 已跳过升级', async () => {
    const g = fakeGui([false]);
    const { deps, s } = stubManualDeps({ feedLatest: FEED });
    await manualCheck(g.gui, deps);
    expect(g.prompts).toHaveLength(1);
    expect(g.prompts[0]!.promptKind).toBe('desktop-upgrade');
    expect(g.prompts[0]!.title).toBe('发现新桌面版本');
    expect(g.prompts[0]!.message).toBe('发现新桌面版本 0.2.1-rc.5（当前 0.2.1-rc.3），升级？');
    expect(g.prompts[0]!.acceptLabel).toBe('立即升级');
    expect(g.prompts[0]!.declineLabel).toBe('暂不升级');
    expect(g.notices).toEqual(['已保持当前版本。']);
    expect(g.of('check-update-done')).toEqual([
      { type: 'check-update-done', message: '已跳过升级' },
    ]);
    expect(s.upgrades).toEqual([]);
    expect(g.of('upgrade-progress')).toEqual([]);
  });

  it('场景 B 接受：upgradeDesktop 执行 + upgrade-progress 转发 → notice 引导登录 → check-update-done 收尾复位 busy', async () => {
    const g = fakeGui([true]);
    const { deps, s } = stubManualDeps({ feedLatest: FEED });
    await manualCheck(g.gui, deps);
    expect(s.upgrades).toEqual([FEED]);
    expect(g.of('upgrade-progress')).toEqual([
      {
        type: 'upgrade-progress',
        phase: 'download',
        percent: 50,
        message: '正在下载新版本桌面（50%）…',
      },
      {
        type: 'upgrade-progress',
        phase: 'install',
        percent: undefined,
        message: '正在安装新版本桌面…',
      },
    ]);
    expect(g.notices).toEqual(['桌面已升级到 0.2.1-rc.5，请登录以同步企业装配包。']);
    expect(g.of('check-update-done')).toEqual([
      { type: 'check-update-done', message: '桌面已升级，请登录以同步企业装配包' },
    ]);
    expect(g.commands.at(-1)).toEqual({
      type: 'check-update-done',
      message: '桌面已升级，请登录以同步企业装配包',
    });
  });

  it('场景 B 升级失败：失败 notice（含原因 + 手动重试指引）→ check-update-done 桌面升级失败', async () => {
    const g = fakeGui([true]);
    const { deps, s } = stubManualDeps({
      feedLatest: FEED,
      upgradeError: new Error('下载内容校验失败，已取消本次升级，请重试。'),
    });
    await manualCheck(g.gui, deps);
    expect(s.upgrades).toEqual([FEED]); // 已尝试升级
    expect(g.notices).toHaveLength(1);
    expect(g.notices[0]).toContain('桌面升级失败');
    expect(g.notices[0]).toContain('下载内容校验失败');
    expect(g.notices[0]).toContain('可再次点击「检查更新」重试');
    expect(g.of('check-update-done')).toEqual([
      { type: 'check-update-done', message: '桌面升级失败' },
    ]);
  });

  it('GUI 协议往返：check-update 事件解析 + check-update-done 命令 ASCII 序列化', () => {
    expect(parseEventLine('{"event":"check-update"}')).toEqual({ event: 'check-update' });
    const cmd: GuiCommand = { type: 'check-update-done', message: '已检查更新' };
    const line = serializeAsciiLine(cmd);
    expect(line).toMatch(/^[\x20-\x7e]+$/);
    expect(JSON.parse(line)).toEqual(cmd);
  });
});

// ── upgradeDesktop（桩 fetch/exec + 隔离 tmpDir）──
const PAYLOAD = Buffer.concat([
  Buffer.from('fake-official-setup-exe-content-'),
  Buffer.alloc(1024, 7), // 稍大体量：百分比进度非平凡
]);
const PAYLOAD_SHA512 = createHash('sha512').update(PAYLOAD).digest('base64');

let upgradeDir: string | undefined;

afterEach(() => {
  if (upgradeDir) rmSync(upgradeDir, { recursive: true, force: true });
  upgradeDir = undefined;
});

function newUpgradeDir(): string {
  upgradeDir = mkdtempSync(join(tmpdir(), 'dsh-upgrade-test-'));
  return upgradeDir;
}

function fetchStub(
  body: Buffer | ReadableStream<Uint8Array>,
  urls: string[],
  status = 200,
): typeof fetch {
  return async (input) => {
    urls.push(String(input));
    return new Response(body, { status, headers: { 'content-length': String(PAYLOAD.length) } });
  };
}

function upgradeFeed(over: Partial<FeedLatest> = {}): FeedLatest {
  return {
    version: '0.2.1-rc.5',
    exeFile: 'deepseek-harness-0.2.1-rc.5-win-x64.exe',
    exeSha512: PAYLOAD_SHA512,
    exeSize: PAYLOAD.length,
    ...over,
  };
}

describe('upgradeDesktop（下载校验 + 静默安装）', () => {
  it('happy path：匿名流式下载 → sha512 通过 → NSIS /S（无 /D 就地覆盖）→ 版本就位 → 临时文件全清', async () => {
    const dir = newUpgradeDir();
    const urls: string[] = [];
    const execCalls: { exe: string; args: string[]; existed: boolean }[] = [];
    const execSetup: SetupExecutor = async (exe, args) => {
      execCalls.push({ exe, args, existed: existsSync(exe) });
      return 0;
    };
    const progress: { phase: string; percent?: number }[] = [];
    const feed = upgradeFeed();
    await upgradeDesktop(feed, (p) => progress.push({ phase: p.phase, percent: p.percent }), {
      serverUrl: 'http://dsh.example.com',
      fetch: fetchStub(PAYLOAD, urls),
      execSetup,
      readDesktopVersion: () => feed.version,
      tmpDir: dir,
    });
    // 匿名下载 URL 契约（serverUrl 尾斜杠规整 + feed exeFile 相对定位）
    expect(urls).toEqual([
      'http://dsh.example.com/updates/feeds/win-x64/deepseek-harness-0.2.1-rc.5-win-x64.exe',
    ]);
    // NSIS 参数契约：仅 /S（不传 /D——按注册表原位置就地覆盖，归编语义同包装安装器）
    expect(execCalls).toHaveLength(1);
    expect(execCalls[0]!.args).toEqual(['/S']);
    expect(execCalls[0]!.existed).toBe(true); // 安装时exe已就位（.part 已转正）
    expect(execCalls[0]!.exe.endsWith('.exe')).toBe(true);
    // 进度：download 百分比单调 → install 阶段
    const percents = progress.filter((p) => p.phase === 'download').map((p) => p.percent ?? -1);
    expect(percents[0]).toBe(0);
    expect(percents.at(-1)).toBe(100);
    expect([...percents].sort((a, b) => a - b)).toEqual(percents);
    expect(progress.some((p) => p.phase === 'install')).toBe(true);
    // 幂等清理：.part 与临时 exe 均不残留
    expect(readdirSync(dir)).toEqual([]);
  });

  it('sha512 不一致：报校验失败 + .part 清理，不执行安装', async () => {
    const dir = newUpgradeDir();
    const urls: string[] = [];
    const execCalls: string[][] = [];
    const execSetup: SetupExecutor = async (_exe, args) => {
      execCalls.push(args);
      return 0;
    };
    const feed = upgradeFeed({ exeSha512: 'AAAAwrong==' });
    await expect(
      upgradeDesktop(feed, () => {}, {
        serverUrl: 'http://x',
        fetch: fetchStub(PAYLOAD, urls),
        execSetup,
        readDesktopVersion: () => feed.version,
        tmpDir: dir,
      }),
    ).rejects.toThrow('下载内容校验失败');
    expect(execCalls).toEqual([]);
    expect(readdirSync(dir)).toEqual([]); // .part 已清
  });

  it('下载中断：报中断 + .part 清理（无损坏残留，可重试）', async () => {
    const dir = newUpgradeDir();
    const broken = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(PAYLOAD.subarray(0, 16));
        c.error(new Error('network reset'));
      },
    });
    const urls: string[] = [];
    await expect(
      upgradeDesktop(upgradeFeed(), () => {}, {
        serverUrl: 'http://x',
        fetch: fetchStub(broken, urls),
        execSetup: async () => 0,
        readDesktopVersion: () => '0.2.1-rc.5',
        tmpDir: dir,
      }),
    ).rejects.toThrow('下载新版本桌面中断');
    expect(readdirSync(dir)).toEqual([]);
  });

  it('安装后版本未就位：结构化错误（期望/本机）+ 临时 exe 清理', async () => {
    const dir = newUpgradeDir();
    const urls: string[] = [];
    const feed = upgradeFeed();
    await expect(
      upgradeDesktop(feed, () => {}, {
        serverUrl: 'http://x',
        fetch: fetchStub(PAYLOAD, urls),
        execSetup: async () => 0,
        readDesktopVersion: () => '0.2.1-rc.3', // 未更新到 feed 版本
        tmpDir: dir,
      }),
    ).rejects.toThrow('期望 0.2.1-rc.5，本机为 0.2.1-rc.3');
    expect(readdirSync(dir)).toEqual([]);
  });

  it('NSIS 静默安装失败（非零退出码）：报安装失败 + 临时 exe 清理', async () => {
    const dir = newUpgradeDir();
    const urls: string[] = [];
    const feed = upgradeFeed();
    await expect(
      upgradeDesktop(feed, () => {}, {
        serverUrl: 'http://x',
        fetch: fetchStub(PAYLOAD, urls),
        execSetup: async () => 3010,
        readDesktopVersion: () => feed.version,
        tmpDir: dir,
      }),
    ).rejects.toThrow('静默安装失败（退出码 3010）');
    expect(readdirSync(dir)).toEqual([]);
  });

  it('下载 HTTP 失败 / 网络不可达：明确错误（检测降级语义外的执行期错误）', async () => {
    const dir = newUpgradeDir();
    const urls: string[] = [];
    await expect(
      upgradeDesktop(upgradeFeed(), () => {}, {
        serverUrl: 'http://x',
        fetch: fetchStub(Buffer.from('not found'), urls, 404),
        execSetup: async () => 0,
        readDesktopVersion: () => '0.2.1-rc.5',
        tmpDir: dir,
      }),
    ).rejects.toThrow('下载新版本桌面失败，请重试。');

    const boom: typeof fetch = async () => {
      throw new Error('fetch failed');
    };
    await expect(
      upgradeDesktop(upgradeFeed(), () => {}, {
        serverUrl: 'http://x',
        fetch: boom,
        execSetup: async () => 0,
        readDesktopVersion: () => '0.2.1-rc.5',
        tmpDir: dir,
      }),
    ).rejects.toThrow('无法连接企业服务器下载新版本桌面，请检查网络后重试。');
  });
});

// ── GuiDialogs（真实对话端口：事件 → Promise 桥接）──
describe('GuiDialogs 事件桥接', () => {
  it('prompt → prompt-accept（kind 匹配）结算 true，先发 prompt 后发 prompt-close；错 kind 不结算', async () => {
    const commands: GuiCommand[] = [];
    const dialogs = new GuiDialogs((c) => commands.push(c));
    const p = dialogs.prompt({
      promptKind: 'desktop-upgrade',
      title: 't',
      message: 'm',
      acceptLabel: 'a',
      declineLabel: 'd',
    });
    let resolved: boolean | undefined;
    void p.then((v) => (resolved = v));
    dialogs.handlePromptAccept('content-sync'); // 错 kind：静默忽略
    await new Promise((r) => setTimeout(r, 0));
    expect(resolved).toBeUndefined();
    dialogs.handlePromptAccept('desktop-upgrade');
    expect(await p).toBe(true);
    expect(commands.map((c) => c.type)).toEqual(['prompt', 'prompt-close']);
  });

  it('prompt → prompt-decline 结算 false；notice → notice-ack 结算并 prompt-close', async () => {
    const commands: GuiCommand[] = [];
    const dialogs = new GuiDialogs((c) => commands.push(c));
    const p = dialogs.prompt({
      promptKind: 'content-sync',
      title: 't',
      message: 'm',
      acceptLabel: 'a',
      declineLabel: 'd',
    });
    dialogs.handlePromptDecline('content-sync');
    expect(await p).toBe(false);
    const n = dialogs.notice('提示文案');
    let acked = false;
    void n.then(() => (acked = true));
    dialogs.handleNoticeAck();
    await n;
    expect(acked).toBe(true);
    expect(commands.map((c) => c.type)).toEqual([
      'prompt',
      'prompt-close',
      'notice',
      'prompt-close',
    ]);
  });
});

// ── GUI 协议新消息往返（gui.ts 纯函数；既有消息见 launcher-flow.test.ts）──
describe('GUI 协议新消息往返', () => {
  it('serializeAsciiLine：prompt / notice / upgrade-progress 中文转 \\uXXXX 纯 ASCII，JSON 往返无损', () => {
    const prompt: GuiCommand = {
      type: 'prompt',
      promptKind: 'desktop-upgrade',
      title: '发现新桌面版本',
      message: '发现新桌面版本 0.2.1-rc.5（当前 0.2.1-rc.3），升级？',
      acceptLabel: '立即升级',
      declineLabel: '暂不升级',
    };
    const line = serializeAsciiLine(prompt);
    expect(line).toMatch(/^[\x20-\x7e]+$/);
    expect(JSON.parse(line)).toEqual(prompt);

    expect(
      JSON.parse(
        serializeAsciiLine({
          type: 'upgrade-progress',
          phase: 'download',
          percent: 42,
          message: '正在下载新版本桌面（42%）…',
        }),
      ),
    ).toEqual({
      type: 'upgrade-progress',
      phase: 'download',
      percent: 42,
      message: '正在下载新版本桌面（42%）…',
    });
    expect(
      JSON.parse(
        serializeAsciiLine({
          type: 'upgrade-progress',
          phase: 'install',
          message: '正在安装新版本桌面…',
        }),
      ),
    ).toEqual({
      type: 'upgrade-progress',
      phase: 'install',
      message: '正在安装新版本桌面…',
    });
    expect(
      JSON.parse(
        serializeAsciiLine({
          type: 'notice',
          message: '新内容需升级桌面后可用（升级后可获取新内容）。',
        }),
      ),
    ).toEqual({
      type: 'notice',
      message: '新内容需升级桌面后可用（升级后可获取新内容）。',
    });
    expect(JSON.parse(serializeAsciiLine({ type: 'prompt-close' }))).toEqual({
      type: 'prompt-close',
    });
  });

  it('parseEventLine：prompt-accept / prompt-decline / notice-ack 解析；未知事件与坏行静默忽略', () => {
    expect(parseEventLine('{"event":"prompt-accept","promptKind":"content-sync"}')).toEqual({
      event: 'prompt-accept',
      promptKind: 'content-sync',
    });
    expect(parseEventLine('{"event":"prompt-decline","promptKind":"desktop-upgrade"}')).toEqual({
      event: 'prompt-decline',
      promptKind: 'desktop-upgrade',
    });
    expect(parseEventLine('{"event":"notice-ack"}')).toEqual({ event: 'notice-ack' });
    expect(parseEventLine('{"event":"prompt-accept","promptKind":"exit-confirm"}')).toEqual({
      event: 'prompt-accept',
      promptKind: 'exit-confirm',
    });
    expect(parseEventLine('{"event":"whatever"}')).toBeNull();
    expect(parseEventLine('not json')).toBeNull();
  });
});
