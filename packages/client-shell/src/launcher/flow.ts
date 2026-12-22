/**
 * @file 企业启动器编排状态机
 * @desc 面板从登录成功后开始，按到拉起桌面的调用链排列。登录在登录框完成，不占面板行。
 *   runFlow 执行 sync / annex / guard / prepare / launch；检查更新由编排层点亮，
 *   同步子行由 runSync 的 onStep 点亮。任一步失败即停，重试从该阶段起点重跑。
 * @author felix-he
 */
import type { ShellConfig } from '../config.js';
import { HOME_DIR, loadSession } from '../config.js';
import { authenticate } from '../login.js';
import { requireEnterpriseSnapshotReapplied } from '../sync/reapply.js';
import { runSync, type SyncStep } from '../sync/command.js';
import {
  annexUpdateFeed,
  desktopVersionGuard,
  launchDesktop,
  refreshDesktopLaunchCredentials,
  VersionGuardError,
} from '../start.js';

export type StepId =
  'check' | 'sync' | 'suite' | 'presets' | 'model' | 'annex' | 'guard' | 'prepare' | 'launch';

export interface StepDef {
  id: StepId;
  label: string;
}

// 面板顺序 = 登录成功后的调用链。登录在登录框完成。check 由 upgrade.ts 点亮，不进 runFlow。
// suite / presets / model 由 sync 的 onStep 点亮；失败重试仍从 sync 整段重跑（同步不落半截状态）。
export const STEPS: readonly StepDef[] = [
  { id: 'check', label: '检查企业更新' },
  { id: 'sync', label: '同步企业装配包' },
  { id: 'suite', label: '安装企业插件' },
  { id: 'presets', label: '同步专家与副本' },
  { id: 'model', label: '同步模型配置' },
  { id: 'annex', label: '改用企业更新地址' },
  { id: 'guard', label: '校验桌面版本' },
  { id: 'prepare', label: '写回配置并刷新凭据' },
  { id: 'launch', label: '启动桌面' },
];

/** runFlow 真正执行的阶段。其余行只被进度回调点亮。 */
const FLOW_STEPS: ReadonlySet<StepId> = new Set(['sync', 'annex', 'guard', 'prepare', 'launch']);

/** 同步回调落到哪一行。保存同步结果仍算在模型配置这一行收尾。 */
const SYNC_ROW: Record<SyncStep, StepId> = {
  entitlement: 'sync',
  artifact: 'sync',
  profiles: 'suite',
  presets: 'presets',
  credentials: 'model',
  commit: 'model',
};

/** 步骤 ID → 面板序号（未知 ID 抛错） */
export function stepIndex(id: StepId): number {
  const i = STEPS.findIndex((s) => s.id === id);
  if (i < 0) throw new Error(`未知编排步骤：${id}`);
  return i;
}

function stepLabel(id: StepId): string {
  return STEPS[stepIndex(id)]!.label;
}

/** 启动器状态行不用 CLI 的「收编」用语。CLI 日志原文不改。 */
function launcherFeedMessage(message: string): string {
  if (message.startsWith('已收编桌面升级源')) return '桌面更新已指向企业服务器';
  if (message.includes('跳过升级源收编')) return '无法设置企业更新地址，已跳过。';
  if (message.includes('升级源收编失败')) return '企业更新地址设置失败，不影响本次启动。';
  return message;
}

// SSO 预留接口位：当前仅实现 'password'；'sso' 为预留扩展点——
// 届时在 login 步骤前增加授权跳转/凭据交换流程，登录方式组件位见 web/src/view.tsx 登录面板（按 init.loginMethods 渲染）。
export type LoginStrategy = 'password' | 'sso';
export const LOGIN_STRATEGY: LoginStrategy = 'password';

export interface StepProgress {
  stepIndex: number;
  state: 'running' | 'done';
  message: string;
}

export interface GuardMismatch {
  expected: string | null;
  actual: string | null;
}

export type FlowResult =
  | { ok: true }
  | {
      ok: false;
      failedStep: StepId;
      failedStepIndex: number;
      error: string;
      guard: GuardMismatch | null;
    };

// 编排步骤依赖（注入式：单元测试桩替 / GUI 接线真实实现，同一状态机）
export interface FlowDeps {
  login: (username: string, password: string) => Promise<void>;
  sync: (report: (step: SyncStep, message: string) => void) => Promise<void>;
  annex: (report: (message: string) => void) => void;
  guard: () => void;
  prepare: () => Promise<void>;
  launch: () => Promise<void>;
}

/**
 * 真实实现：直连 CLI 既有核心机制（复用约束——机制本体零重写）
 * @param cfg 壳配置
 * @returns 接线完成的编排步骤依赖
 */
export function realDeps(cfg: ShellConfig): FlowDeps {
  return {
    login: async (username, password) => {
      try {
        await authenticate(cfg, username, password);
      } catch (err) {
        throw new Error(humanizeNetworkError(err), { cause: err });
      }
    },
    sync: async (report) => {
      const session = loadSession();
      if (!session) throw new Error('登录会话已失效，请重新登录。');
      await runSync(cfg, session, { onStep: report });
    },
    annex: (report) => {
      const show = (message: string) => report(launcherFeedMessage(message));
      annexUpdateFeed(cfg, { log: show, warn: show });
    },
    guard: () => {
      desktopVersionGuard(cfg);
    },
    prepare: async () => {
      // 写回先于换发（与 cmdStart 同链；无快照硬阻断，不进 spawn）
      requireEnterpriseSnapshotReapplied(HOME_DIR);
      await refreshDesktopLaunchCredentials(cfg);
    },
    launch: async () => {
      launchDesktop(cfg);
    },
  };
}

/**
 * node fetch 网络层失败的原始 message（"fetch failed"）对员工不可读——
 * 启动器语境映射为指引文案（仅 GUI 侧使用；CLI 文案不涉，保持 dsh-ent 行为不变）。
 * 不拼接 serverUrl：登录失败提示行仅 320px 单行，带 URL 必被截断且会把「请检查网络」
 * 挤出可视区；serverUrl 本就不进日志，排障靠壳配置文件（CONFIG_PATH）核对。
 * @param err 原始错误
 * @returns 面向员工的错误文案
 */
function humanizeNetworkError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('fetch failed')) {
    return '无法连接企业服务器，请检查网络后重试。';
  }
  return msg;
}

/**
 * 版本失配的 GUI 指引文案（沿用 start 语义：先重同步、再走「检查更新…」、最后联系管理员——
 * 去掉 dsh-ent 命令行引用，面向零命令行的企业员工）
 * @param expected 企业要求的桌面版本
 * @param actual 本机桌面版本
 * @returns 面向员工的指引文案
 */
export function guardGuidance(expected: string | null, actual: string | null): string {
  if (expected == null && actual == null) {
    return '尚未同步企业装配包。请点击「重 试」重新同步。';
  }
  return `桌面版本不匹配：装配包要求的桌面版本是 ${expected ?? '未知'}，本机是 ${actual ?? '未知'}。
请点击「重 试」重新同步企业装配包；若仍不匹配，请通过应用菜单「检查更新…」安装匹配的桌面，或联系管理员。`;
}

/** 会话失效必须回登录框，不能停在编排面板上重试 */
export function needsRelogin(message: string): boolean {
  return (
    message.includes('请重新登录') ||
    message.includes('登录会话已失效') ||
    message.includes('登录已过期')
  );
}

export interface RunFlowOptions {
  from: StepId; // 重试游标：从失败步骤起重跑（幂等前提——sync 整目录重建 / annex 幂等 / 守卫纯读）
  deps: FlowDeps;
  onProgress: (progress: StepProgress) => void;
}

/**
 * 顺序执行 from 起的全部步骤；任一步抛错立即返回失败结果（不进半配置态：后续步骤不执行）
 * @param options 执行选项（from 重试游标 / deps 步骤依赖 / onProgress 进度回调）
 * @returns 执行结果（ok 或失败步骤与错误信息）
 */
export async function runFlow(options: RunFlowOptions): Promise<FlowResult> {
  const fromIndex = stepIndex(options.from);
  for (let i = fromIndex; i < STEPS.length; i++) {
    const step = STEPS[i]!;
    if (!FLOW_STEPS.has(step.id)) continue;
    let failedAt = i;
    const emit = (index: number, state: 'running' | 'done', message: string) => {
      failedAt = index;
      options.onProgress({ stepIndex: index, state, message });
    };
    emit(i, 'running', `${step.label}…`);
    try {
      switch (step.id) {
        case 'sync': {
          let row: StepId = 'sync';
          await options.deps.sync((syncStep, message) => {
            const next = SYNC_ROW[syncStep];
            if (next !== row) {
              emit(stepIndex(row), 'done', `${stepLabel(row)}完成`);
              row = next;
            }
            emit(stepIndex(next), 'running', message);
          });
          emit(stepIndex(row), 'done', `${stepLabel(row)}完成`);
          for (const id of ['suite', 'presets', 'model'] as const) {
            if (stepIndex(id) > stepIndex(row)) emit(stepIndex(id), 'done', `${stepLabel(id)}完成`);
          }
          break;
        }
        case 'annex':
          options.deps.annex((message) => emit(i, 'running', message));
          break;
        case 'guard':
          options.deps.guard();
          break;
        case 'prepare':
          await options.deps.prepare();
          break;
        case 'launch':
          await options.deps.launch();
          break;
        default:
          break;
      }
      if (step.id !== 'sync') emit(i, 'done', `${step.label}完成`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const guard =
        err instanceof VersionGuardError ? { expected: err.expected, actual: err.actual } : null;
      return {
        ok: false,
        failedStep: step.id,
        failedStepIndex: failedAt,
        error: guard ? guardGuidance(guard.expected, guard.actual) : message,
        guard,
      };
    }
  }
  return { ok: true };
}
