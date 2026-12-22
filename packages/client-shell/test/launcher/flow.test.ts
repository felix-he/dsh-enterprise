// 企业启动器测试：编排状态机（注入桩——不弹窗不触网）与 GUI 桥协议纯函数。
// GUI 渲染本体（host.exe + web 前端）由真机验证覆盖（任务纪律：显示登录窗即算验证）。
import { describe, expect, it, vi } from 'vitest';
import * as start from '../../src/start.js';
import * as syncReapply from '../../src/sync/reapply.js';

const { VersionGuardError, launchEnterpriseDesktop } = start;
import {
  guardGuidance,
  runFlow,
  stepIndex,
  STEPS,
  type FlowDeps,
  type FlowResult,
  type StepProgress,
} from '../../src/launcher/flow.js';
import { parseEventLine, serializeAsciiLine } from '../../src/launcher/gui.js';

// 依赖桩：按调用序记录步骤名；行为可逐项覆写
function fakeDeps(overrides?: Partial<FlowDeps>): { deps: FlowDeps; calls: string[] } {
  const calls: string[] = [];
  const deps: FlowDeps = {
    login: async () => {
      calls.push('login');
    },
    sync: async () => {
      calls.push('sync');
    },
    annex: () => {
      calls.push('annex');
    },
    guard: () => {
      calls.push('guard');
    },
    prepare: async () => {
      calls.push('prepare');
    },
    launch: async () => {
      calls.push('launch');
    },
    ...overrides,
  };
  return { deps, calls };
}

async function flow(
  from: Parameters<typeof runFlow>[0]['from'],
  deps: FlowDeps,
): Promise<{ result: FlowResult; events: StepProgress[] }> {
  const events: StepProgress[] = [];
  const result = await runFlow({ from, deps, onProgress: (p) => events.push(p) });
  return { result, events };
}

describe('runFlow 编排状态机', () => {
  it('面板行按登录后调用链排列；runFlow 执行阶段成对回报，同步子行在无回调时标完成', async () => {
    const { deps, calls } = fakeDeps();
    const { result, events } = await flow('sync', deps);
    expect(result).toEqual({ ok: true });
    expect(calls).toEqual(['sync', 'annex', 'guard', 'prepare', 'launch']);
    expect(STEPS.map((s) => s.label)).toEqual([
      '检查企业更新',
      '同步企业装配包',
      '安装企业插件',
      '同步专家与副本',
      '同步模型配置',
      '改用企业更新地址',
      '校验桌面版本',
      '写回配置并刷新凭据',
      '启动桌面',
    ]);
    const executed = ['annex', 'guard', 'prepare', 'launch'] as const;
    for (const id of executed) {
      const index = stepIndex(id);
      const label = STEPS[index]!.label;
      expect(events).toContainEqual({ stepIndex: index, state: 'running', message: `${label}…` });
      expect(events).toContainEqual({ stepIndex: index, state: 'done', message: `${label}完成` });
    }
    for (const id of ['sync', 'suite', 'presets', 'model'] as const) {
      expect(events).toContainEqual({
        stepIndex: stepIndex(id),
        state: 'done',
        message: `${STEPS[stepIndex(id)]!.label}完成`,
      });
    }
    expect(events.some((event) => event.stepIndex === stepIndex('check'))).toBe(false);
  });

  it('sync 失败：停在失败步；重试 from=sync 时整段重跑', async () => {
    const calls: string[] = [];
    let syncAttempts = 0;
    const deps: FlowDeps = {
      login: async () => {
        calls.push('login');
      },
      sync: async () => {
        calls.push('sync');
        if (++syncAttempts === 1) throw new Error('下载失败：HTTP 500'); // 首次失败，重试成功
      },
      annex: () => {
        calls.push('annex');
      },
      guard: () => {
        calls.push('guard');
      },
      prepare: async () => {
        calls.push('prepare');
      },
      launch: async () => {
        calls.push('launch');
      },
    };
    const { result, events } = await flow('sync', deps);
    expect(result).toMatchObject({
      ok: false,
      failedStep: 'sync',
      failedStepIndex: stepIndex('sync'),
      error: '下载失败：HTTP 500',
    });
    expect(calls).toEqual(['sync']);
    expect(events.at(-1)).toEqual({
      stepIndex: stepIndex('sync'),
      state: 'running',
      message: '同步企业装配包…',
    });

    const okRun = await flow('sync', deps);
    expect(okRun.result).toEqual({ ok: true });
    expect(calls).toEqual(['sync', 'sync', 'annex', 'guard', 'prepare', 'launch']);
  });

  it('版本锚失配（guard）：硬阻断 + 结构化失配信息；error 为 GUI 指引文案', async () => {
    const { deps } = fakeDeps({
      guard: () => {
        throw new VersionGuardError('0.2.1-rc.2', '0.2.0', 'CLI 原文案（不直接呈现给 GUI）');
      },
    });
    const { result } = await flow('guard', deps);
    expect(result).toMatchObject({
      ok: false,
      failedStep: 'guard',
      failedStepIndex: stepIndex('guard'),
      guard: { expected: '0.2.1-rc.2', actual: '0.2.0' },
    });
    if (!result.ok) {
      expect(result.error).toContain('0.2.1-rc.2');
      expect(result.error).toContain('0.2.0');
      expect(result.error).toContain('联系管理员');
    }
  });

  it('sync 子步骤失败：叉号落在当前子行，重试游标仍是 sync', async () => {
    const { deps } = fakeDeps({
      sync: async (report) => {
        report('profiles', '正在挂载企业套件…');
        throw new Error('裁剪失败');
      },
    });
    const { result } = await flow('sync', deps);
    expect(result).toMatchObject({
      ok: false,
      failedStep: 'sync',
      failedStepIndex: stepIndex('suite'),
      error: '裁剪失败',
    });
  });

  it('launch 失败（KCT 不阻断，spawn 失败阻断）：failedStep=launch', async () => {
    const { deps } = fakeDeps({
      launch: async () => {
        throw new Error('spawn 失败');
      },
    });
    const { result } = await flow('launch', deps);
    expect(result).toMatchObject({ ok: false, failedStep: 'launch', error: 'spawn 失败' });
  });
});

describe('守卫失配 GUI 指引文案（沿用 start 语义：先 sync→检查更新→联系管理员）', () => {
  it('含版本对比、重试指引与联系管理员；尚未同步时不编造版本号', () => {
    const text = guardGuidance('0.2.1-rc.2', '0.2.0');
    expect(text).toContain('装配包要求的桌面版本是 0.2.1-rc.2');
    expect(text).toContain('本机是 0.2.0');
    expect(text).toContain('重新同步企业装配包');
    expect(text).toContain('检查更新');
    expect(text).toContain('联系管理员');
    expect(guardGuidance(null, null)).toBe('尚未同步企业装配包。请点击「重 试」重新同步。');
  });
});

describe('launchEnterpriseDesktop', () => {
  it('写回失败时不 spawn', async () => {
    vi.spyOn(syncReapply, 'requireEnterpriseSnapshotReapplied').mockImplementation(() => {
      throw new Error('请先同步企业装配包');
    });
    const launchSpy = vi.spyOn(start, 'launchDesktop').mockImplementation(() => {});

    await expect(
      launchEnterpriseDesktop({
        desktopExePath: 'C:\\fake\\DeepSeek.exe',
        desktopRuntimeJson: 'C:\\fake\\runtime.json',
        serverUrl: 'http://127.0.0.1:8787',
      }),
    ).rejects.toThrow('请先同步企业装配包');
    expect(launchSpy).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});

describe('GUI 桥协议纯函数', () => {
  it('serializeAsciiLine：中文转 \\uXXXX 纯 ASCII 行（免疫 PS 控制台代码页），JSON 往返无损', () => {
    const line = serializeAsciiLine({ type: 'success', message: '桌面已启动，本窗口将自动关闭。' });
    expect(line).toMatch(/^[\x20-\x7e]+$/);
    expect(JSON.parse(line)).toEqual({
      type: 'success',
      message: '桌面已启动，本窗口将自动关闭。',
    });
  });

  it('parseEventLine：协议内事件解析、坏行与未知事件静默忽略', () => {
    expect(parseEventLine('{"event":"ready"}')).toEqual({ event: 'ready' });
    expect(parseEventLine('{"event":"login","username":"u","password":"p"}')).toEqual({
      event: 'login',
      username: 'u',
      password: 'p',
    });
    expect(parseEventLine('{"event":"retry"}')).toEqual({ event: 'retry' });
    expect(parseEventLine('{"event":"closed"}')).toEqual({ event: 'closed' });
    expect(parseEventLine('{"event":"whatever"}')).toBeNull();
    expect(parseEventLine('not json')).toBeNull();
    expect(parseEventLine('')).toBeNull();
  });
});
