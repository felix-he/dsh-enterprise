/**
 * @file 启动器前端状态机
 * @desc 纯函数 reducer：(state, GuiCommand) => state——指令全集分支与旧壳 ps-script.ts
 *   Handle-Message 逐分支语义等价：progress 及 prompt/notice/upgrade-progress 置 busy=true
 *   （旧壳 Show-Overlay 副作用），login-error/error/success/check-update-done 复位 busy=false；
 *   init 按 labels 重建步骤列表 + loginMethods 登录方式列表（不切面板、不动 busy）；progress/
 *   error 的 stepIndex 越界仅忽略步骤标记（旧壳 if 边界判断）；login-error/check-update-done
 *   切回登录面板时隐藏重试按钮（旧壳 Show-Login 副作用）。单测见 web/test/state.test.ts。
 * @author felix-he
 */
import type { GuiCommand, PromptKind } from '../../src/launcher/gui.js';

/** 编排步骤渲染态：pending=未开始（无前缀）/ running=▶ / done=✓ / failed=✗（旧壳标记语义） */
export interface StepState {
  label: string;
  status: 'pending' | 'running' | 'done' | 'failed';
}

/** 消息文字颜色语义（对齐旧壳 ForeColor：Firebrick 红 / Green 绿 / Black 黑） */
export type MessageTone = 'black' | 'firebrick' | 'green';

/** 覆盖面板形态（对齐旧壳 overlayMode：'prompt' | 'notice' | 'upgrade'） */
export interface OverlayState {
  kind: 'prompt' | 'notice' | 'upgrade';
  title: string;
  message: string;
  /** prompt 专属：回传 prompt-accept / prompt-decline 时携带 */
  promptKind?: PromptKind;
  /** prompt/notice 确认按钮文案（notice 恒「继 续」） */
  acceptLabel?: string;
  /** prompt 专属：拒绝按钮文案 */
  declineLabel?: string;
  /** upgrade-progress 专属：download=连续百分比 / install=跑马灯（不确定进度） */
  phase?: 'download' | 'install';
  /** download 阶段百分比（0-100，钳制） */
  percent?: number;
  /** 按钮点击后禁用（防双击重复回传；下次 prompt/notice 显示时复位——旧壳 Enabled 语义） */
  buttonsDisabled: boolean;
}

export interface LauncherState {
  /** 底层面板：login=登录表单 / flow=编排面板（步骤列表+状态行所在层） */
  panel: 'login' | 'flow';
  /** 登录方式列表（init 下发；本期恒 ['password']——登录面板按此渲染方式组件位） */
  loginMethods: string[];
  /** 编排进行中：登录/检查更新/重试点击防重复触发；变化时镜像给 C# 宿主做关窗二次确认 */
  busy: boolean;
  steps: StepState[];
  /** 编排面板状态行（progress/error/success 更新） */
  statusMessage: string;
  statusTone: MessageTone;
  /** 编排面板「重 试」按钮（error 指令显示，retry 点击隐藏） */
  showRetry: boolean;
  /** 登录窗消息区（login-error 红 / check-update-done 黑） */
  loginMessage: string;
  loginMessageTone: 'firebrick' | 'black';
  /** 覆盖面板（null=隐藏；prompt/notice/upgrade 三形态） */
  overlay: OverlayState | null;
}

export const INITIAL_LAUNCHER_STATE: LauncherState = {
  panel: 'login',
  loginMethods: ['password'], // init 到达前默认：旧壳恒渲染账号密码表单
  busy: false,
  steps: [],
  statusMessage: '',
  statusTone: 'black',
  showRetry: false,
  loginMessage: '',
  loginMessageTone: 'firebrick',
  overlay: null,
};

/** download 百分比钳制 0-100（旧壳同语义；缺省视为 0） */
function clampPercent(percent: number): number {
  return Math.min(100, Math.max(0, percent));
}

/**
 * 指令归约：全部 GuiCommand 分支已接进状态结构
 * @param state 当前状态
 * @param command 宿主下发/mock 播放的指令
 * @returns 新状态（纯函数，不修改入参）
 */
export function launcherReducer(state: LauncherState, command: GuiCommand): LauncherState {
  switch (command.type) {
    case 'init': {
      // 旧壳 init 仅动态创建步骤 Label（初始隐藏，Show-Flow 时可见）；不切面板、不动 busy。
      // 重复 init 重建列表（旧壳每实例仅发一次，防御性重建无害——不叠加）。
      const steps: StepState[] = command.labels.map((label) => ({
        label,
        status: 'pending' as const,
      }));
      // 运行时防御：宿主漏发 loginMethods（类型必填）时回落 password——旧壳恒密码表单
      const loginMethods = Array.isArray(command.loginMethods) ? command.loginMethods : ['password'];
      return { ...state, steps, loginMethods };
    }
    case 'progress': {
      // 旧壳：Hide-Overlay + Show-Flow + 置步骤断标 + 状态行黑字 + busy=true。
      // stepIndex 越界仅忽略步骤标记（旧壳 if 边界判断），状态行/busy/面板照常。
      const inRange = command.stepIndex >= 0 && command.stepIndex < state.steps.length;
      const steps = inRange
        ? state.steps.map((step, i) =>
            i === command.stepIndex ? { ...step, status: command.state } : step,
          )
        : state.steps;
      return {
        ...state,
        steps,
        panel: 'flow',
        overlay: null,
        statusMessage: command.message,
        statusTone: 'black',
        busy: true,
      };
    }
    case 'login-error':
      // 旧壳：busy=false + Hide-Overlay + Show-Login（副作用隐藏重试按钮）+ 红字错误（复位 check-update-done 的黑字）
      return {
        ...state,
        busy: false,
        overlay: null,
        panel: 'login',
        showRetry: false,
        loginMessage: command.message,
        loginMessageTone: 'firebrick',
      };
    case 'error': {
      // 旧壳：busy=false + Hide-Overlay + ✗ 步骤断标（越界仅忽略标记）+ 状态行红字 + 显示重试按钮（面板保持 flow）
      const inRange = command.stepIndex >= 0 && command.stepIndex < state.steps.length;
      const steps = inRange
        ? state.steps.map((step, i) =>
            i === command.stepIndex ? { ...step, status: 'failed' as const } : step,
          )
        : state.steps;
      return {
        ...state,
        steps,
        busy: false,
        overlay: null,
        statusMessage: command.message,
        statusTone: 'firebrick',
        showRetry: true,
      };
    }
    case 'prompt':
      // 旧壳 Show-Overlay 置 busy；按钮文案全由 Node 下发（哑渲染不解释语义）
      return {
        ...state,
        busy: true,
        overlay: {
          kind: 'prompt',
          title: command.title,
          message: command.message,
          promptKind: command.promptKind,
          acceptLabel: command.acceptLabel,
          declineLabel: command.declineLabel,
          buttonsDisabled: false,
        },
      };
    case 'notice':
      // 旧壳：标题恒「提 示」、单按钮恒「继 续」；Show-Overlay 置 busy
      return {
        ...state,
        busy: true,
        overlay: {
          kind: 'notice',
          title: '提 示',
          message: command.message,
          acceptLabel: '继 续',
          buttonsDisabled: false,
        },
      };
    case 'upgrade-progress':
      // 旧壳：标题恒「桌面升级」；download=连续百分比（钳制 0-100）/ install=跑马灯
      return {
        ...state,
        busy: true,
        overlay: {
          kind: 'upgrade',
          title: '桌面升级',
          message: command.message,
          phase: command.phase,
          percent: command.phase === 'download' ? clampPercent(command.percent ?? 0) : undefined,
          buttonsDisabled: false,
        },
      };
    case 'prompt-close':
      // 旧壳 Hide-Overlay 仅隐藏覆盖层：面板与 busy 均不变（busy 由后续指令复位）
      return { ...state, overlay: null };
    case 'success':
      // 旧壳：busy=false + Hide-Overlay + 状态行绿字 + 隐藏重试（面板保持 flow）
      return {
        ...state,
        busy: false,
        overlay: null,
        statusMessage: command.message,
        statusTone: 'green',
        showRetry: false,
      };
    case 'check-update-done':
      // 旧壳：busy=false（notice/upgrade-progress 置位后必须在此复位）+ Show-Login（副作用隐藏重试按钮）+ 中性黑字
      return {
        ...state,
        busy: false,
        overlay: null,
        panel: 'login',
        showRetry: false,
        loginMessage: command.message,
        loginMessageTone: 'black',
      };
    case 'close':
      // 关窗由 C# 宿主执行（页面无动作）；占位分支保持指令全集覆盖
      return state;
    default:
      return state;
  }
}
