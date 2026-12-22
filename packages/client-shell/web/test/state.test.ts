// 启动器前端状态机单测：reducer 纯函数与旧壳 ps-script.ts Handle-Message 逐分支语义等价。
// gui.ts 仅经 import type 消费（vitest esbuild 转换擦除类型导入——运行时零依赖 Node 侧模块）。
// 用户动作（login/retry 置 busy、覆盖面板按钮点击禁用）发生在 main.tsx actions 层；
// 此处按等价状态构造模拟其归约结果。
import { describe, expect, it } from 'vitest';
import type { GuiCommand } from '../../src/launcher/gui.js';
import { INITIAL_LAUNCHER_STATE, launcherReducer, type LauncherState } from '../src/state.js';

/** 标准三步 init 指令（多数用例的前置） */
function init(labels: string[] = ['步骤一', '步骤二', '步骤三']): GuiCommand {
  return { type: 'init', labels, loginMethods: ['password'] };
}

/** 从初始态过一遍 init 的便捷态 */
function initState(labels?: string[]): LauncherState {
  return launcherReducer(INITIAL_LAUNCHER_STATE, init(labels));
}

/** 多指令顺序归约 */
function reduceAll(state: LauncherState, commands: readonly GuiCommand[]): LauncherState {
  return commands.reduce(launcherReducer, state);
}

// ── init ──
describe('init 指令', () => {
  it('按 labels 生成 pending 步骤列表并记录 loginMethods（不切面板、不动 busy）', () => {
    const s = launcherReducer(INITIAL_LAUNCHER_STATE, init(['a', 'b']));
    expect(s.steps).toEqual([
      { label: 'a', status: 'pending' },
      { label: 'b', status: 'pending' },
    ]);
    expect(s.loginMethods).toEqual(['password']);
    expect(s.panel).toBe('login');
    expect(s.busy).toBe(false);
  });

  it('重复 init 重建步骤列表（不叠加）', () => {
    const first = initState(['一', '二', '三']);
    const second = launcherReducer(first, init(['仅一步']));
    expect(second.steps).toEqual([{ label: '仅一步', status: 'pending' }]);
  });

  it('宿主漏发 loginMethods（运行时防御）回落 password 表单', () => {
    // 经 JSON.parse 构造不合规指令（模拟旧版本宿主下发体，绕过编译期类型检查）
    const malformed = JSON.parse('{"type":"init","labels":["a","b"]}') as GuiCommand;
    const s = launcherReducer(INITIAL_LAUNCHER_STATE, malformed);
    expect(s.loginMethods).toEqual(['password']);
    expect(s.steps.map((step) => step.label)).toEqual(['a', 'b']);
  });
});

// ── progress ──
describe('progress 指令', () => {
  it('running：标记对应步骤 + 状态行黑字 + busy=true + 切 flow 面板 + 关覆盖层', () => {
    const withOverlay = reduceAll(INITIAL_LAUNCHER_STATE, [
      init(),
      {
        type: 'prompt',
        promptKind: 'content-sync',
        title: 't',
        message: 'm',
        acceptLabel: 'a',
        declineLabel: 'd',
      },
    ]);
    const s = launcherReducer(withOverlay, {
      type: 'progress',
      stepIndex: 1,
      state: 'running',
      message: '正在同步…',
    });
    expect(s.steps[1]).toEqual({ label: '步骤二', status: 'running' });
    expect(s.statusMessage).toBe('正在同步…');
    expect(s.statusTone).toBe('black');
    expect(s.busy).toBe(true);
    expect(s.panel).toBe('flow');
    expect(s.overlay).toBeNull();
  });

  it('done：步骤标记转为 done', () => {
    const s = launcherReducer(initState(), { type: 'progress', stepIndex: 2, state: 'done', message: '完成' });
    expect(s.steps[2]).toEqual({ label: '步骤三', status: 'done' });
  });

  it('stepIndex 越界（超上界）：仅忽略步骤标记，状态行/busy/面板照常', () => {
    const s = launcherReducer(initState(), { type: 'progress', stepIndex: 99, state: 'running', message: 'm' });
    expect(s.steps.map((step) => step.status)).toEqual(['pending', 'pending', 'pending']);
    expect(s.statusMessage).toBe('m');
    expect(s.busy).toBe(true);
    expect(s.panel).toBe('flow');
  });

  it('stepIndex 负数：仅忽略步骤标记', () => {
    const s = launcherReducer(initState(), { type: 'progress', stepIndex: -1, state: 'running', message: 'm' });
    expect(s.steps.map((step) => step.status)).toEqual(['pending', 'pending', 'pending']);
    expect(s.statusMessage).toBe('m');
  });
});

// ── login-error ──
describe('login-error 指令', () => {
  it('回登录面板 + 红字 + busy 复位 + 覆盖层关', () => {
    const duringLogin = reduceAll(INITIAL_LAUNCHER_STATE, [
      init(),
      { type: 'progress', stepIndex: 0, state: 'running', message: '登录企业账号…' },
    ]);
    const s = launcherReducer(duringLogin, { type: 'login-error', message: '用户名或密码错误。' });
    expect(s.panel).toBe('login');
    expect(s.busy).toBe(false);
    expect(s.overlay).toBeNull();
    expect(s.loginMessage).toBe('用户名或密码错误。');
    expect(s.loginMessageTone).toBe('firebrick');
  });

  it('隐藏重试按钮（旧壳 Show-Login 副作用）', () => {
    const withRetry = reduceAll(INITIAL_LAUNCHER_STATE, [
      init(),
      { type: 'progress', stepIndex: 0, state: 'running', message: 'm' },
      { type: 'error', stepIndex: 0, message: '失败' },
    ]);
    expect(withRetry.showRetry).toBe(true);
    const s = launcherReducer(withRetry, { type: 'login-error', message: '登录凭据失效。' });
    expect(s.panel).toBe('login');
    expect(s.showRetry).toBe(false);
  });
});

// ── error ──
describe('error 指令', () => {
  it('✗ 标记对应步骤 + 状态行红字 + 重试按钮出现 + busy 复位（面板保持 flow）', () => {
    const duringFlow = reduceAll(INITIAL_LAUNCHER_STATE, [
      init(),
      { type: 'progress', stepIndex: 0, state: 'done', message: 'm' },
    ]);
    const s = launcherReducer(duringFlow, { type: 'error', stepIndex: 1, message: '同步失败。' });
    expect(s.steps[1]).toEqual({ label: '步骤二', status: 'failed' });
    expect(s.statusMessage).toBe('同步失败。');
    expect(s.statusTone).toBe('firebrick');
    expect(s.showRetry).toBe(true);
    expect(s.busy).toBe(false);
    expect(s.panel).toBe('flow');
    expect(s.overlay).toBeNull();
  });

  it('stepIndex 越界：步骤列表不变，其余照常', () => {
    const s = launcherReducer(initState(), { type: 'error', stepIndex: 42, message: '失败' });
    expect(s.steps.map((step) => step.status)).toEqual(['pending', 'pending', 'pending']);
    expect(s.statusMessage).toBe('失败');
    expect(s.showRetry).toBe(true);
  });
});

// ── prompt ──
describe('prompt 指令', () => {
  const PROMPT: GuiCommand = {
    type: 'prompt',
    promptKind: 'desktop-upgrade',
    title: '发现桌面新版本',
    message: '是否立即升级？',
    acceptLabel: '立即升级',
    declineLabel: '暂不升级',
  };

  it('覆盖面板双按钮动态文案 + busy=true + 按钮可点（buttonsDisabled=false）', () => {
    const s = launcherReducer(initState(), PROMPT);
    expect(s.busy).toBe(true);
    expect(s.overlay).toEqual({
      kind: 'prompt',
      title: '发现桌面新版本',
      message: '是否立即升级？',
      promptKind: 'desktop-upgrade',
      acceptLabel: '立即升级',
      declineLabel: '暂不升级',
      buttonsDisabled: false,
    });
  });

  it('上次点击后的禁用态在新 prompt 显示时复位（旧壳 Enabled 语义）', () => {
    const shown = launcherReducer(initState(), PROMPT);
    // 模拟用户点击后 actions 层的归约结果（两键齐禁用防双击）
    const clicked: LauncherState = {
      ...shown,
      overlay: shown.overlay ? { ...shown.overlay, buttonsDisabled: true } : null,
    };
    const again = launcherReducer(clicked, { ...PROMPT, promptKind: 'content-sync' });
    expect(again.overlay?.buttonsDisabled).toBe(false);
    expect(again.overlay?.promptKind).toBe('content-sync');
  });
});

// ── notice ──
describe('notice 指令', () => {
  it('覆盖面板单按钮：标题恒「提 示」、按钮恒「继 续」+ busy=true', () => {
    const s = launcherReducer(initState(), { type: 'notice', message: '复用现有配置。' });
    expect(s.busy).toBe(true);
    expect(s.overlay).toEqual({
      kind: 'notice',
      title: '提 示',
      message: '复用现有配置。',
      acceptLabel: '继 续',
      buttonsDisabled: false,
    });
  });
});

// ── upgrade-progress ──
describe('upgrade-progress 指令', () => {
  it('download：标题恒「桌面升级」+ 连续百分比 + busy=true', () => {
    const s = launcherReducer(initState(), {
      type: 'upgrade-progress',
      phase: 'download',
      percent: 8,
      message: '正在下载升级包…',
    });
    expect(s.busy).toBe(true);
    expect(s.overlay?.kind).toBe('upgrade');
    expect(s.overlay?.title).toBe('桌面升级');
    expect(s.overlay?.phase).toBe('download');
    expect(s.overlay?.percent).toBe(8);
  });

  it('download percent 钳制 0-100（负→0、超限→100、缺省→0）', () => {
    const clamp = (percent?: number): number | undefined =>
      launcherReducer(initState(), { type: 'upgrade-progress', phase: 'download', percent, message: 'm' })
        .overlay?.percent;
    expect(clamp(-5)).toBe(0);
    expect(clamp(150)).toBe(100);
    expect(clamp(undefined)).toBe(0);
  });

  it('install：跑马灯形态（phase=install、无百分比）', () => {
    const s = launcherReducer(initState(), {
      type: 'upgrade-progress',
      phase: 'install',
      message: '正在安装…',
    });
    expect(s.overlay?.phase).toBe('install');
    expect(s.overlay?.percent).toBeUndefined();
  });
});

// ── prompt-close ──
describe('prompt-close 指令', () => {
  it('覆盖面板复位 overlay=null，busy 与面板不变（复位由后续指令承担）', () => {
    const prompted = launcherReducer(initState(), {
      type: 'prompt',
      promptKind: 'content-sync',
      title: 't',
      message: 'm',
      acceptLabel: 'a',
      declineLabel: 'd',
    });
    const s = launcherReducer(prompted, { type: 'prompt-close' });
    expect(s.overlay).toBeNull();
    expect(s.busy).toBe(true); // 旧壳 Hide-Overlay 不触碰 busy
    expect(s.panel).toBe('login'); // 面板不动
  });
});

// ── success ──
describe('success 指令', () => {
  it('状态行绿字 + busy 复位 + 重试按钮隐藏 + 覆盖层关（面板保持 flow）', () => {
    const withRetry = reduceAll(INITIAL_LAUNCHER_STATE, [
      init(),
      { type: 'progress', stepIndex: 0, state: 'running', message: 'm' },
      { type: 'error', stepIndex: 0, message: '失败' },
      { type: 'progress', stepIndex: 0, state: 'done', message: '重试成功' },
    ]);
    const s = launcherReducer(withRetry, { type: 'success', message: '桌面已启动。' });
    expect(s.statusMessage).toBe('桌面已启动。');
    expect(s.statusTone).toBe('green');
    expect(s.busy).toBe(false);
    expect(s.showRetry).toBe(false);
    expect(s.overlay).toBeNull();
    expect(s.panel).toBe('flow');
  });
});

// ── check-update-done ──
describe('check-update-done 指令', () => {
  it('回登录面板 + 中性黑字 + busy 复位 + 重试按钮隐藏', () => {
    // 前置：error 出现重试按钮后重试成功（showRetry 曾为 true），再走检查更新收尾
    const withRetry = reduceAll(INITIAL_LAUNCHER_STATE, [
      init(),
      { type: 'progress', stepIndex: 0, state: 'running', message: 'm' },
      { type: 'error', stepIndex: 0, message: '失败' },
      { type: 'login-error', message: '回到登录' },
    ]);
    const s = launcherReducer(withRetry, { type: 'check-update-done', message: '已是最新版本。' });
    expect(s.panel).toBe('login');
    expect(s.loginMessage).toBe('已是最新版本。');
    expect(s.loginMessageTone).toBe('black');
    expect(s.busy).toBe(false);
    expect(s.showRetry).toBe(false);
  });
});

// ── close ──
describe('close 指令', () => {
  it('关窗由 C# 宿主执行：页面无动作，状态原样', () => {
    const s = initState(['一']);
    expect(launcherReducer(s, { type: 'close' })).toEqual(s);
  });
});

// ── busy 全程轨迹 ──
describe('busy 置位与复位轨迹', () => {
  it('登录（progress）→ error 复位 → 重试 → 重跑（progress）→ success 复位', () => {
    let s = initState();
    s = launcherReducer(s, { type: 'progress', stepIndex: 0, state: 'running', message: '登录企业账号…' });
    expect(s.busy).toBe(true); // 登录进行中
    s = launcherReducer(s, { type: 'error', stepIndex: 1, message: '同步失败。' });
    expect(s.busy).toBe(false); // 失败呈现 → 重试按钮出现
    // 用户点「重 试」= actions 层置 busy=true（main.tsx）+ 隐藏重试按钮
    s = { ...s, busy: true, showRetry: false };
    s = launcherReducer(s, { type: 'progress', stepIndex: 1, state: 'running', message: '重试同步…' });
    expect(s.busy).toBe(true); // 重跑进行中
    s = launcherReducer(s, { type: 'success', message: '配置完成。' });
    expect(s.busy).toBe(false); // 成功收尾
    expect(s.showRetry).toBe(false);
  });

  it('prompt/notice/upgrade-progress 均置 busy，prompt-close 不复位', () => {
    const prompt = launcherReducer(INITIAL_LAUNCHER_STATE, {
      type: 'prompt',
      promptKind: 'content-sync',
      title: 't',
      message: 'm',
      acceptLabel: 'a',
      declineLabel: 'd',
    });
    expect(prompt.busy).toBe(true);
    const notice = launcherReducer(prompt, { type: 'prompt-close' });
    expect(notice.busy).toBe(true); // prompt-close 不动 busy
    const upgraded = launcherReducer(notice, { type: 'upgrade-progress', phase: 'install', message: 'm' });
    expect(upgraded.busy).toBe(true);
  });
});

// ── 纯函数契约 ──
describe('纯函数契约', () => {
  it('归约不修改入参状态与指令对象', () => {
    const state = reduceAll(INITIAL_LAUNCHER_STATE, [
      init(),
      { type: 'progress', stepIndex: 0, state: 'running', message: 'm' },
    ]);
    const stateSnapshot = structuredClone(state);
    const cmd: GuiCommand = { type: 'progress', stepIndex: 1, state: 'done', message: 'n' };
    const cmdSnapshot = structuredClone(cmd);
    launcherReducer(state, cmd);
    expect(state).toEqual(stateSnapshot);
    expect(cmd).toEqual(cmdSnapshot);
  });
});
