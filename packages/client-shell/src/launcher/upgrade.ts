/**
 * @file 企业启动器分步升级编排
 * @desc 检测-决策层消费 detect.ts 信号（decide() 纯函数），按场景矩阵驱动 GUI 提示与执行；
 *   runFlow 保持唯一执行器（STEPS 顺序与复用语义不动）。场景语义：
 *   - completion 补齐态：不可拒——版本锚阻断强制补齐（"只升桌面"是暂态）；新发行物仍不适配
 *     （管理员态）呈现联系管理员指引，重试 = 重跑检测；信号不可得同样重试检测，均不进 sync。
 *   - desktop 场景 B：两段确认（先升桌面 → 完成后确认 sync）；第一段拒绝 → 单线供给提示后
 *     走已物化内容；第二段拒绝 → 中途退出态（下次启动被版本锚阻断，强制补齐）。
 *   - content 场景 A：独立确认独立升拒；拒绝 → 已物化内容继续 + "升级后可获取新内容"。
 *   - locked 内容锁定（单线供给）：绝不执行 sync——发行物 desktopVersion 硬校验会把不适配
 *     误报为同步失败；已物化内容（旧锚 = 本机）继续可用。
 *   - none：基线升级（首启 / 锚或 sync-state 缺失）静默全量 sync；
 *     稳态预标装配包三行已跳过后仍同步模型配置，再进 annex。
 *   检测失败降级：任一信号不可得 → null 信号 → decide() 自然走 none/降级路径，不阻断启动。
 *   幂等与中断安全：升级下载中断/校验失败清理 .part（重试全新下载）；NSIS 覆盖安装幂等；
 *   编排任何失败不进半配置态（runFlow 失败即停语义不变）。
 * @author felix-he
 */
import { createHash } from 'node:crypto';
import { createWriteStream, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { cmpSemver } from '@dsh-enterprise/shared';
import type { Entitlement } from '../api.js';
import type { SyncState } from '../sync/command.js';
import { installOfficialSilently, type SetupExecutor } from '../installer/orchestrate.js';
import { decide, type DetectDecision, type DetectSignals, type FeedLatest } from './detect.js';
import {
  needsRelogin,
  stepIndex,
  type FlowResult,
  type StepId,
  type StepProgress,
} from './flow.js';
import type { GuiCommand, PromptKind } from './gui.js';

// ── GUI 对话端口（编排层面向端口编程；GuiDialogs 为真实实现，单测整块桩替）──
export interface PromptRequest {
  promptKind: PromptKind;
  title: string;
  message: string;
  acceptLabel: string;
  declineLabel: string;
}

export interface GuiDialogPort {
  send(command: GuiCommand): void;
  prompt(req: PromptRequest): Promise<boolean>; // resolve(true) = 接受 / resolve(false) = 拒绝
  notice(message: string): Promise<void>; // resolve = 用户点击「继 续」
}

// 编排依赖（注入式：单测桩替不触网/不弹窗；main.ts 接线真实实现——沿用 FlowDeps 纪律）
export interface OrchestrateDeps {
  fetchFeedLatest: () => Promise<FeedLatest | null>;
  readLocalDesktopVersion: () => string | null;
  readLocalAnchor: () => string | null;
  readSyncState: () => SyncState | null;
  fetchEntitlement: () => Promise<Entitlement>; // 失败由编排层统一降级为 null 信号（检测失败降级）
  /** 跳过整包 sync 时仍落盘模型（失败须吞掉，不阻断 annex 链） */
  syncModelProfile: () => Promise<void>;
  runFlow: (from: StepId, onProgress: (p: StepProgress) => void) => Promise<FlowResult>;
  upgradeDesktop: (
    feedLatest: FeedLatest,
    onProgress: (p: UpgradeProgress) => void,
  ) => Promise<void>;
}

// 重试游标：GUI「重 试」按此刻所处阶段路由（main.ts 持有并分发）
export type RetryCursor =
  | { kind: 'flow'; from: StepId } // 编排步失败：从失败步重跑
  | { kind: 'detection' } // 检测信号不可得 / 补齐不适配：重跑检测（feed 重拉）
  | { kind: 'upgrade'; feedLatest: FeedLatest }; // 桌面升级失败：重跑升级段（幂等）

export type OrchestrateResult =
  | { kind: 'launched' } // flow 全链成功——桌面已拉起（main 呈现成功并自动关窗）
  | { kind: 'exited' } // 场景 B 第二段拒绝（中途退出态）——main 直接关窗
  | { kind: 'failed'; retry: RetryCursor | null }; // 错误面板已呈现；retry=null = 回登录表单等非重试路径

// ── 信号收集 + 场景判定（可复用入口：启动编排与手动「检查更新」共用同一决策面）──
export interface DetectOutcome {
  signals: DetectSignals;
  decision: DetectDecision;
  feedLatest: FeedLatest | null;
}

/**
 * 信号收集 + 场景判定（启动编排与手动「检查更新」共用的决策面）
 * @param deps 编排依赖（fetchEntitlement 失败整体降级为 null 信号）
 * @returns 检测信号、场景决策与 feed 单值
 */
export async function gatherAndDecide(deps: OrchestrateDeps): Promise<DetectOutcome> {
  const feedLatest = await deps.fetchFeedLatest(); // 永不抛错（失败 null → 检测降级）
  const localDesktop = deps.readLocalDesktopVersion();
  const anchor = deps.readLocalAnchor();
  const syncState = deps.readSyncState();
  const ent = await deps.fetchEntitlement().catch(() => null); // ent 拉取失败 → 信号整体置 null
  const signals: DetectSignals = {
    feedVersion: feedLatest?.version ?? null,
    localDesktop,
    anchor,
    localRevision: syncState?.revision ?? null,
    localArtifactVersion: syncState?.artifactVersion ?? null,
    entRevision: ent?.revision ?? null,
    entArtifactVersion: ent?.artifact?.version ?? null,
    entArtifactDesktopVersion: ent?.artifact?.desktopVersion ?? null,
  };
  return { signals, decision: decide(signals), feedLatest };
}

/**
 * 内容变化信号（与 decide() 同源判定；用于场景 B 第一段拒绝后的单线供给文案区分）
 * @param signals 检测信号
 * @returns 双侧信号齐备且 revision 或发行物版本不同时为 true
 */
function contentChangedBetween(signals: DetectSignals): boolean {
  return (
    (signals.entRevision != null &&
      signals.localRevision != null &&
      signals.entRevision !== signals.localRevision) ||
    (signals.entArtifactVersion != null &&
      signals.localArtifactVersion != null &&
      signals.entArtifactVersion !== signals.localArtifactVersion)
  );
}

/**
 * 登录后编排入口（main.ts onLogin 成功后调用；检测重试时重入）：按 decide() 场景矩阵驱动
 * GUI 提示与执行
 * @param gui GUI 对话端口
 * @param deps 编排依赖
 * @returns 编排结果（launched / exited / failed + 重试游标）
 */
export async function orchestrate(
  gui: GuiDialogPort,
  deps: OrchestrateDeps,
): Promise<OrchestrateResult> {
  gui.send({
    type: 'progress',
    stepIndex: stepIndex('check'),
    state: 'running',
    message: '正在检查企业更新…',
  });
  const { signals, decision, feedLatest } = await gatherAndDecide(deps);
  const finishCheck = (message: string) => {
    gui.send({
      type: 'progress',
      stepIndex: stepIndex('check'),
      state: 'done',
      message,
    });
  };

  switch (decision.scenario) {
    case 'completion': {
      if (decision.completable === true) {
        // 补齐专属指引（补齐态识别——非通用失配文案：用户上次"只升桌面"未 sync）
        finishCheck('桌面已升级，正在同步企业装配包…');
        return runFlowStage(gui, deps, 'sync');
      }
      // completable false / null：不进 sync（desktopVersion 硬校验必败 / 信号不可得），重试 = 重跑检测
      const message =
        decision.completable === false
          ? `桌面已升级到 ${signals.localDesktop ?? '未知'}，但最新装配包仍要求桌面版本 ${signals.entArtifactDesktopVersion ?? '未知'}，暂不能继续。\n请点击「重 试」重新检查（管理员发布新版装配包后即可继续），或联系管理员。`
          : '桌面已升级，但暂时无法连接企业服务器获取更新信息。\n请点击「重 试」重新检查。';
      gui.send({ type: 'error', stepIndex: stepIndex('check'), message });
      return { kind: 'failed', retry: { kind: 'detection' } };
    }
    case 'desktop': {
      // 检查行保持进行中，直到升级结束或用户跳过。升级过程在遮罩里，不能先把这一行打勾。
      const accepted = await gui.prompt({
        promptKind: 'desktop-upgrade',
        title: '发现新桌面版本',
        message: `发现新桌面版本 ${feedLatest!.version}（当前 ${signals.localDesktop ?? '未知'}），升级？`,
        acceptLabel: '立即升级',
        declineLabel: '暂不升级',
      });
      if (!accepted) {
        finishCheck('已跳过本次桌面升级');
        // 第一段拒绝（可无限期拒绝）：已物化内容继续；有内容更新时按单线供给提示
        const contentChanged = contentChangedBetween(signals);
        await gui.notice(
          contentChanged
            ? '已保持当前桌面版本。升级桌面后才能同步新的企业装配包。'
            : '已跳过本次升级。',
        );
        return runFlowStage(gui, deps, 'annex', {
          syncSkipMessage: '已跳过同步企业装配包',
        });
      }
      return runUpgradeStage(gui, deps, feedLatest!);
    }
    case 'content': {
      finishCheck('企业更新检查完成');
      // 场景 A：独立确认独立升拒
      const accepted = await gui.prompt({
        promptKind: 'content-sync',
        title: '企业装配包更新',
        message: '有可用的企业装配包更新，立即同步？',
        acceptLabel: '立即同步',
        declineLabel: '暂 不',
      });
      if (accepted) return runFlowStage(gui, deps, 'sync');
      await gui.notice('已保持当前企业装配包。');
      return runFlowStage(gui, deps, 'annex', {
        syncSkipMessage: '已跳过同步企业装配包',
      });
    }
    case 'locked': {
      finishCheck('企业更新检查完成');
      // 内容锁定（单线供给）：绝不执行 sync（防 desktopVersion 硬校验误报为失败）
      await gui.notice('新的企业装配包需要先升级桌面。');
      return runFlowStage(gui, deps, 'annex', {
        syncSkipMessage: '已跳过同步企业装配包',
      });
    }
    case 'none':
    default: {
      finishCheck('企业更新检查完成');
      // 基线检查：首启 / 基线升级（无锚或无 sync-state）→ 静默全量 sync
      //（localRevision == null ⇔ sync-state 缺失/无效——readSyncState 类型校验后整体返回 null）
      if (signals.anchor == null || signals.localRevision == null) {
        return runFlowStage(gui, deps, 'sync');
      }
      return runFlowStage(gui, deps, 'annex', { syncSkipMessage: '已是最新，跳过同步' });
    }
  }
}

export interface RunFlowStageOptions {
  syncSkipMessage?: string; // 有值 = 进入 annex 前把装配包三行预标为已跳过
}

/**
 * flow 执行呈现（runFlow 唯一执行器；失败即停不进半配置态）
 * @param gui GUI 对话端口
 * @param deps 编排依赖
 * @param from 起始步骤（重试游标）
 * @param options 可选：进入 annex 前预标 sync 行为已跳过
 * @returns 编排结果（失败附编排步重试游标）
 */
export async function runFlowStage(
  gui: GuiDialogPort,
  deps: OrchestrateDeps,
  from: StepId,
  options?: RunFlowStageOptions,
): Promise<OrchestrateResult> {
  if (options?.syncSkipMessage) {
    for (const id of ['sync', 'suite', 'presets'] as const) {
      gui.send({
        type: 'progress',
        stepIndex: stepIndex(id),
        state: 'done',
        message: options.syncSkipMessage,
      });
    }
  }
  if (from === 'annex') {
    gui.send({
      type: 'progress',
      stepIndex: stepIndex('model'),
      state: 'running',
      message: '正在同步模型配置…',
    });
    await deps.syncModelProfile().catch(() => undefined);
    gui.send({
      type: 'progress',
      stepIndex: stepIndex('model'),
      state: 'done',
      message: '同步模型配置完成',
    });
  }
  const result = await deps.runFlow(from, (p) =>
    gui.send({ type: 'progress', stepIndex: p.stepIndex, state: p.state, message: p.message }),
  );
  if (result.ok) return { kind: 'launched' };
  if (needsRelogin(result.error)) {
    gui.send({ type: 'login-error', message: result.error });
    return { kind: 'failed', retry: null };
  }
  gui.send({ type: 'error', stepIndex: result.failedStepIndex, message: result.error });
  return { kind: 'failed', retry: { kind: 'flow', from: result.failedStep } };
}

/**
 * 场景 B 升级段（第一段确认后）：下载校验 + 静默覆盖安装（幂等，失败可整段重试）→ 第二段确认
 * @param gui GUI 对话端口
 * @param deps 编排依赖
 * @param feedLatest 企业 feed 最新版单值
 * @returns 编排结果（第二段拒绝 = 中途退出态）
 */
export async function runUpgradeStage(
  gui: GuiDialogPort,
  deps: OrchestrateDeps,
  feedLatest: FeedLatest,
): Promise<OrchestrateResult> {
  try {
    await deps.upgradeDesktop(feedLatest, (p) =>
      gui.send({
        type: 'upgrade-progress',
        phase: p.phase,
        percent: p.percent,
        message: p.message,
      }),
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    gui.send({
      type: 'error',
      stepIndex: stepIndex('check'),
      message: `桌面升级失败：${message} 请点击「重 试」重新升级。`,
    });
    return { kind: 'failed', retry: { kind: 'upgrade', feedLatest } };
  }
  gui.send({
    type: 'progress',
    stepIndex: stepIndex('check'),
    state: 'done',
    message: '桌面已升级',
  });
  // 场景 B 第二段：桌面已就位，确认同步装配包
  const accepted = await gui.prompt({
    promptKind: 'completion-sync',
    title: '桌面升级完成',
    message: `桌面已升级到 ${feedLatest.version}，现在同步企业装配包？`,
    acceptLabel: '立即同步',
    declineLabel: '退 出',
  });
  if (!accepted) {
    // 中途退出态：本次不 sync——下次启动识别为补齐态（版本锚阻断拉起，强制补齐）
    return { kind: 'exited' };
  }
  return runFlowStage(gui, deps, 'sync');
}

export interface ManualCheckDeps {
  fetchFeedLatest: () => Promise<FeedLatest | null>; // 永不抛错（失败 null → 按无更新提示）
  readLocalDesktopVersion: () => string | null;
  upgradeDesktop: (
    feedLatest: FeedLatest,
    onProgress: (p: UpgradeProgress) => void,
  ) => Promise<void>;
}

/**
 * 手动检查更新：登录窗匿名子集检测
 * 登录窗是唯一停留窗（成功后自动关窗），手动检查 = 匿名信号子集：feed 最新版 vs 本机桌面
 * （场景 A/补齐需 entitlement，未登录态不可得）。场景 B 呈现与启动时一致的第一段确认与升级段
 * （许可登录前升桌面）；升级完成后不进 sync（无登录态）：引导登录，登录后 orchestrate
 * 识别补齐态强制补齐，闭环。其余情况（无更新/检测失败）提示后引导登录。
 * 每条路径都以 check-update-done 收尾——PS 侧复位 busy 并回登录窗（notice/upgrade-progress
 * 均置 busy，不复位会卡死登录与检查按钮）
 * @param gui GUI 对话端口
 * @param deps 手动检查依赖（匿名子集：fetchFeedLatest / readLocalDesktopVersion / upgradeDesktop）
 */
export async function manualCheck(gui: GuiDialogPort, deps: ManualCheckDeps): Promise<void> {
  const feedLatest = await deps.fetchFeedLatest();
  const localDesktop = deps.readLocalDesktopVersion();
  // 无信号（feed 不可达 / 本机版本不可读 / 无更新）→ 引导登录（登录后 orchestrate 全量检测）
  if (!feedLatest || !localDesktop || cmpSemver(feedLatest.version, localDesktop) <= 0) {
    await gui.notice('桌面已是最新版本；登录后将自动检查企业装配包更新。');
    gui.send({ type: 'check-update-done', message: '已检查更新' });
    return;
  }
  // 场景 B 第一段：文案对齐 orchestrate（呈现与启动时检测一致）
  const accepted = await gui.prompt({
    promptKind: 'desktop-upgrade',
    title: '发现新桌面版本',
    message: `发现新桌面版本 ${feedLatest.version}（当前 ${localDesktop}），升级？`,
    acceptLabel: '立即升级',
    declineLabel: '暂不升级',
  });
  if (!accepted) {
    await gui.notice('已保持当前版本。');
    gui.send({ type: 'check-update-done', message: '已跳过升级' });
    return;
  }
  try {
    await deps.upgradeDesktop(feedLatest, (p) =>
      gui.send({
        type: 'upgrade-progress',
        phase: p.phase,
        percent: p.percent,
        message: p.message,
      }),
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await gui.notice(`桌面升级失败：${message} 可再次点击「检查更新」重试。`);
    gui.send({ type: 'check-update-done', message: '桌面升级失败' });
    return;
  }
  // 升级完成不进 sync（无登录态）：引导登录，登录后 orchestrate 识别补齐态强制补齐
  await gui.notice(`桌面已升级到 ${feedLatest.version}，请登录以同步企业装配包。`);
  gui.send({ type: 'check-update-done', message: '桌面已升级，请登录以同步企业装配包' });
}

// ── 桌面升级执行 ──
export interface UpgradeProgress {
  phase: 'download' | 'install';
  percent?: number; // download 阶段 0-100（install 阶段时长不可预估，无百分比）
  message: string;
}

export interface UpgradeDeps {
  serverUrl: string; // 企业 feed 下载基址（匿名通道）
  fetch?: typeof fetch; // 注入式（单测桩替）
  execSetup: SetupExecutor; // NSIS 执行器（真实接线 = installer/orchestrate.ts spawnOfficialSetup）
  readDesktopVersion: () => string | null; // 安装后复读本机 runtime.json
  tmpDir?: string; // .part 落盘目录（默认系统临时目录；单测注入隔离目录）
}

/**
 * 流式匿名下载企业 feed exe（`${serverUrl}/updates/feeds/win-x64/${exeFile}`，无会话头）→
 * sha512(base64) 与 feed 值比对（electron-updater 同形态）→ NSIS /S 静默覆盖安装（不传 /D：
 * 按注册表原位置就地覆盖，包装安装器归编同语义）→ 复读 runtime.json 断言版本就位。
 * 全程幂等：下载中断/校验失败即清 .part（重试全新下载）；安装后临时 exe 必清（成功/失败均清）
 * @param feedLatest 企业 feed 最新版单值
 * @param onProgress 升级进度回调（download 带百分比，install 不确定进度）
 * @param deps 升级依赖（serverUrl/execSetup/readDesktopVersion 必备；fetch/tmpDir 可注入）
 * @throws Error 下载/校验/安装/版本断言任一失败
 */
export async function upgradeDesktop(
  feedLatest: FeedLatest,
  onProgress: (p: UpgradeProgress) => void,
  deps: UpgradeDeps,
): Promise<void> {
  const url = `${deps.serverUrl.replace(/\/+$/, '')}/updates/feeds/win-x64/${feedLatest.exeFile}`;
  // 本地临时文件名只从 version 派生（exeFile 来自网络数据，不直接拼本地路径——防穿越写盘）
  const exePath = join(
    deps.tmpDir ?? tmpdir(),
    `dsh-desktop-upgrade-${feedLatest.version.replace(/[^A-Za-z0-9._-]/g, '_')}.exe`,
  );
  const partPath = `${exePath}.part`;

  onProgress({
    phase: 'download',
    percent: 0,
    message: `正在下载新版本桌面（${feedLatest.version}）…`,
  });
  const doFetch = deps.fetch ?? fetch;
  let res: Response;
  try {
    res = await doFetch(url, { redirect: 'follow' }); // 匿名通道：feed 本就无会话（electron-updater 同语义）
  } catch {
    throw new Error('无法连接企业服务器下载新版本桌面，请检查网络后重试。');
  }
  if (!res.ok || !res.body) {
    throw new Error('下载新版本桌面失败，请重试。');
  }

  const total = Number(res.headers.get('content-length')) || feedLatest.exeSize || 0;
  const hash = createHash('sha512');
  let received = 0;
  let lastPercent = -1;
  const track = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      hash.update(chunk);
      received += chunk.length;
      if (total > 0) {
        const percent = Math.min(99, Math.floor((received * 100) / total)); // 100% 留给下载完成时点
        if (percent > lastPercent) {
          lastPercent = percent;
          onProgress({ phase: 'download', percent, message: `正在下载新版本桌面（${percent}%）…` });
        }
      }
      cb(null, chunk);
    },
  });
  try {
    await pipeline(
      Readable.fromWeb(res.body as import('node:stream/web').ReadableStream),
      track,
      createWriteStream(partPath),
    );
  } catch (err) {
    rmSync(partPath, { force: true }); // 中断不留半截文件（重试全新下载）
    throw new Error('下载新版本桌面中断，请检查网络后重试。', { cause: err });
  }
  onProgress({ phase: 'download', percent: 100, message: '新版本桌面下载完成，正在校验…' });

  if (hash.digest('base64') !== feedLatest.exeSha512) {
    rmSync(partPath, { force: true });
    throw new Error('下载内容校验失败，已取消本次升级，请重试。');
  }
  renameSync(partPath, exePath);

  onProgress({ phase: 'install', message: '正在安装新版本桌面…' });
  try {
    await installOfficialSilently(exePath, undefined, deps.execSetup); // installDir=undefined → 无 /D（就地覆盖）
    const applied = deps.readDesktopVersion();
    if (applied !== feedLatest.version) {
      throw new Error(
        `桌面升级后版本校验失败：期望 ${feedLatest.version}，本机为 ${applied ?? '未知'}。请重试；若持续失败请联系管理员。`,
      );
    }
  } finally {
    rmSync(exePath, { force: true }); // 安装后清理临时安装包（成功/失败均清——幂等重试语义）
  }
}

/**
 * 真实 GUI 对话端口：回调式 GUI 事件 → Promise 式 prompt/notice 桥接
 * main.ts 把 gui.ts 的 prompt-accept / prompt-decline / notice-ack 事件接进 handle* 方法；
 * prompt-close（恢复下层视图）由本类在事件结算后主动下发——PS 保持哑渲染
 */
export class GuiDialogs implements GuiDialogPort {
  private promptPending: { promptKind: PromptKind; resolve: (accepted: boolean) => void } | null =
    null;
  private noticePending: { resolve: () => void } | null = null;

  constructor(private readonly sendCommand: (command: GuiCommand) => void) {}

  send(command: GuiCommand): void {
    this.sendCommand(command);
  }

  /**
   * 双按钮确认提示（防御：异常时序下旧挂起提示按拒绝结算，不挂起编排）
   * @param req 提示请求（类型/标题/文案/按钮标签）
   * @returns 用户是否接受
   */
  prompt(req: PromptRequest): Promise<boolean> {
    this.promptPending?.resolve(false); // 防御：异常时序下旧提示按拒绝结算（不挂起编排）
    return new Promise((resolve) => {
      this.promptPending = { promptKind: req.promptKind, resolve };
      this.sendCommand({ type: 'prompt', ...req });
    });
  }

  /**
   * 单按钮提示（用户点击「继 续」后 resolve）
   * @param message 提示文案
   */
  notice(message: string): Promise<void> {
    return new Promise((resolve) => {
      this.noticePending = { resolve };
      this.sendCommand({ type: 'notice', message });
    });
  }

  handlePromptAccept(promptKind: PromptKind): void {
    this.settlePrompt(promptKind, true);
  }

  handlePromptDecline(promptKind: PromptKind): void {
    this.settlePrompt(promptKind, false);
  }

  /** 通知面板「继 续」结算：下发 prompt-close 恢复下层视图后 resolve */
  handleNoticeAck(): void {
    const pending = this.noticePending;
    if (!pending) return;
    this.noticePending = null;
    this.sendCommand({ type: 'prompt-close' });
    pending.resolve();
  }

  /**
   * promptKind 匹配当前挂起提示才结算（哑渲染器迟到/重复事件静默忽略）
   * @param promptKind 事件携带的提示类型
   * @param accepted 是否接受
   */
  private settlePrompt(promptKind: PromptKind, accepted: boolean): void {
    const pending = this.promptPending;
    if (!pending || pending.promptKind !== promptKind) return;
    this.promptPending = null;
    this.sendCommand({ type: 'prompt-close' });
    pending.resolve(accepted);
  }
}
