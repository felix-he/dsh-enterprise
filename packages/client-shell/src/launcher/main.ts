/**
 * @file 企业启动器入口
 * @desc 桌面版本检测与分步升级 + 手动检查入口与自举更新：config 预检 → 自举更新检查
 *   （GUI 前，selfupdate.ts：失配自动换体并重启接续）→ GUI 登录窗 → 登录前匿名预取桌面
 *   feed（后台非阻塞，结果缓存）→ 登录 → 检测-决策-编排（upgrade.ts orchestrate：
 *   场景 A / B / 补齐 / 锁定 / 无更新）→ runFlow 执行器收尾拉起 Desktop。任一步失败
 *   GUI 呈现错误 + 重试（游标路由：编排步 / 检测 / 升级段），不进半配置态。
 *   入口形态（对齐 installer/main.ts 与 contract.ts 布局契约）：本文件为启动器唯一入口，
 *   服务端封装时以本文件为锚点，经 esbuild bundle（内嵌 host.exe 与 WebView2 前端资产，
 *   运行时提取见 gui.ts）+ Node SEA 封为免安装单文件 exe，zip 内为 payload/launcher.exe（部署后 launcher.exe）。
 *   本地 tsx 可运行：pnpm --filter @dsh-enterprise/client-shell exec tsx src/launcher/main.ts
 *   本地验证纪律：GUI 弹窗即可验证；如需验证失败态，设 DSH_ENT_DIR 指向隔离目录 + 假 serverUrl
 *   （绝不触碰真实 ~/.dsh-enterprise 与活跃 dogfood 运行态）。
 * @author felix-he
 */
import { existsSync } from 'node:fs';
import { fetchEntitlement } from '../api.js';
import { CONFIG_PATH, HOME_DIR, loadConfig, loadSession } from '../config.js';
import { trySyncModelProfile } from '../sync/model-profile.js';
import { spawnOfficialSetup } from '../installer/orchestrate.js';
import {
  fetchFeedLatest,
  readLocalAnchor,
  readLocalDesktopVersion,
  readSyncState,
  type FeedLatest,
} from './detect.js';
import { realDeps, runFlow, STEPS } from './flow.js';
import { openLauncherGui, showFatalBox, type LauncherGui } from './gui.js';
import { maybeSelfUpdate } from './selfupdate.js';
import {
  GuiDialogs,
  manualCheck,
  orchestrate,
  runFlowStage,
  runUpgradeStage,
  upgradeDesktop,
  type OrchestrateDeps,
  type OrchestrateResult,
  type RetryCursor,
} from './upgrade.js';

// feed 预取缓存新鲜度：登录前预取 → 登录后检测复用；过期（登录耗时长）或检测重试时重拉
const FEED_CACHE_TTL_MS = 60_000;

/**
 * 登录前 feed 预取器（双时点检测的登录前时点——取数在前、提示在登录后：
 * 保证第一段确认时用户已具备登录态，第二段 sync 必然可执行）
 * @param serverUrl 企业 server 地址
 * @returns 预取器（warmup 后台预取 / invalidate 失效缓存 / get 取数带 TTL 缓存）
 */
function createFeedProvider(serverUrl: string) {
  let cache: { latest: FeedLatest | null; at: number } | null = null;
  const get = async (): Promise<FeedLatest | null> => {
    if (cache && Date.now() - cache.at < FEED_CACHE_TTL_MS) return cache.latest;
    const latest = await fetchFeedLatest(serverUrl); // 永不抛错（失败 null → 检测降级）
    cache = { latest, at: Date.now() };
    return latest;
  };
  return { warmup: () => void get(), invalidate: () => (cache = null), get };
}

// 模块级接线态（main() 一次性装配；GUI 事件回调经此访问——沿 retryFrom 模块级先例）
let gui: LauncherGui;
let dialogs: GuiDialogs;
let flowDeps: ReturnType<typeof realDeps>;
let orchDeps: OrchestrateDeps;
let feedProvider: ReturnType<typeof createFeedProvider>;
let retryCursor: RetryCursor | null = null;

/** 装配根：config 预检 → 自举更新 → 依赖接线 → GUI 回路（后续流程由 GUI 事件驱动） */
async function main(): Promise<void> {
  // config 预检：安装器产物必含 config.json；缺失 = 安装未完成——GUI 无控制台，弹窗指引而非静默退出。
  //（字段残缺属异常态，loadConfig 仍按 CLI 语义 console+exit(1)——安装器产物不会残缺）
  if (!existsSync(CONFIG_PATH)) {
    showFatalBox('未找到企业配置。请重新运行企业安装包，或联系管理员。');
    process.exit(1);
  }
  const cfg = loadConfig();
  // 自举更新：启动最早阶段（GUI 前）检查自更新——已完成换体并重启接续则当前进程退出
  if (await maybeSelfUpdate(cfg.serverUrl)) process.exit(0);
  flowDeps = realDeps(cfg);
  feedProvider = createFeedProvider(cfg.serverUrl);
  orchDeps = {
    fetchFeedLatest: () => feedProvider.get(),
    readLocalDesktopVersion: () => readLocalDesktopVersion(cfg),
    readLocalAnchor: () => readLocalAnchor(),
    readSyncState: () => readSyncState(),
    fetchEntitlement: () => {
      const session = loadSession();
      if (!session) throw new Error('登录会话已失效');
      return fetchEntitlement(cfg, session);
    },
    syncModelProfile: async () => {
      const session = loadSession();
      if (!session) return;
      await trySyncModelProfile(cfg, session, HOME_DIR);
    },
    runFlow: (from, onProgress) => runFlow({ from, deps: flowDeps, onProgress }),
    upgradeDesktop: (feedLatest, onProgress) =>
      upgradeDesktop(feedLatest, onProgress, {
        serverUrl: cfg.serverUrl,
        execSetup: spawnOfficialSetup,
        readDesktopVersion: () => readLocalDesktopVersion(cfg),
      }),
  };

  gui = openLauncherGui({
    onReady: () => {
      // 窗体就绪：下发步骤文案（flow.ts STEPS 单一来源）+ 登录方式（本期恒密码表单；后期扩 'wechat-qr' 等）
      // + 后台预取桌面 feed（非阻塞，不占登录窗）
      gui.send({ type: 'init', labels: STEPS.map((s) => s.label), loginMethods: ['password'] });
      feedProvider.warmup();
    },
    onLogin: (username, password) => {
      void handleLogin(username, password);
    },
    onCheckUpdate: () => {
      void handleCheckUpdate();
    },
    onRetry: () => {
      void handleRetry();
    },
    onPromptAccept: (promptKind) => dialogs.handlePromptAccept(promptKind),
    onPromptDecline: (promptKind) => dialogs.handlePromptDecline(promptKind),
    onNoticeAck: () => dialogs.handleNoticeAck(),
    onClosed: () => {
      process.exit(0); // 用户关窗/渲染窗退出：主进程随之退出，不留无窗后台进程
    },
  });
  dialogs = new GuiDialogs((command) => gui.send(command)); // 事件只会在本行完成后到达（PS 启动异步）
}

/**
 * 登录（编排外前置——realDeps.login 含 humanizeNetworkError 文案；失败回登录表单，不进编排面板）
 * → 成功后进入检测-决策-编排（upgrade.ts）
 * @param username 用户名
 * @param password 密码
 */
async function handleLogin(username: string, password: string): Promise<void> {
  try {
    await flowDeps.login(username, password);
  } catch (err) {
    gui.send({
      type: 'login-error',
      message: `登录失败：${err instanceof Error ? err.message : String(err)}`,
    });
    return;
  }
  retryCursor = null;
  presentOutcome(await orchestrate(dialogs, orchDeps));
}

/**
 * 编排结果呈现（launched / exited / failed 三类；错误面板已由编排层呈现，此处只管收尾与游标）
 * @param result 编排结果
 */
function presentOutcome(result: OrchestrateResult): void {
  if (result.kind === 'launched') {
    retryCursor = null;
    gui.send({ type: 'success', message: '桌面已启动，本窗口将自动关闭。' });
    setTimeout(() => {
      gui.send({ type: 'close' });
      process.exit(0); // 兜底：close 指令经 PS 关窗回传 closed 事件，此处直接退出防 PS 端异常时主进程滞留
    }, 2000);
    return;
  }
  if (result.kind === 'exited') {
    // 场景 B 第二段拒绝（中途退出态）：直接关窗——下次启动识别为补齐态，版本锚阻断强制补齐
    retryCursor = null;
    gui.send({ type: 'close' });
    return;
  }
  retryCursor = result.retry; // failed：错误面板 + 重试按钮（游标路由见 handleRetry）
}

/**
 * 重试游标路由：编排步重跑 / 检测重跑 / 升级段重跑（幂等：.part 清理 + NSIS 覆盖安装）
 */
async function handleRetry(): Promise<void> {
  const cursor = retryCursor;
  if (!cursor) return;
  let result: OrchestrateResult;
  if (cursor.kind === 'flow') {
    result = await runFlowStage(dialogs, orchDeps, cursor.from);
  } else if (cursor.kind === 'detection') {
    feedProvider.invalidate(); // 检测重试强制重拉 feed（管理员可能已适配新发行物）
    result = await orchestrate(dialogs, orchDeps);
  } else {
    result = await runUpgradeStage(dialogs, orchDeps, cursor.feedLatest);
  }
  presentOutcome(result);
}

/**
 * 手动检查更新：匿名子集检测（登录窗触发；feed 缓存失效重拉保新鲜）
 * deps 复用 orchDeps 已接线的匿名三件（fetchFeedLatest / readLocalDesktopVersion / upgradeDesktop
 * ——与 main() 中 cfg 接线同源，签名一致），免额外模块级状态
 */
async function handleCheckUpdate(): Promise<void> {
  feedProvider.invalidate();
  await manualCheck(dialogs, {
    fetchFeedLatest: orchDeps.fetchFeedLatest,
    readLocalDesktopVersion: orchDeps.readLocalDesktopVersion,
    upgradeDesktop: orchDeps.upgradeDesktop,
  });
}

main().catch((err: unknown) => {
  // 启动器自身异常（GUI 未开/桥异常）：GUI 程序无控制台——致命弹窗兜底呈现
  console.error(err);
  showFatalBox('企业启动器遇到问题，请重新打开。若仍然失败，请联系管理员。');
  process.exit(1);
});
