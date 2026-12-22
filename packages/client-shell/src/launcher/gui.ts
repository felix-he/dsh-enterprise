/**
 * @file 启动器 GUI 桥
 * @desc Node ↔ WebView2 宿主（host.exe：C# WinForms 哑壳 + web/dist Preact 单文件页）双向
 *   JSON 行协议。Node 为主进程与唯一逻辑主体（编排/登录/状态机全在 TS），宿主与页面仅哑渲染。
 * @author felix-he
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { getRawAsset, isSea } from 'node:sea';
import { fileURLToPath } from 'node:url';
import { ensureWebview2Runtime } from './webview2-runtime.js';

// ── 协议类型（唯一事实源；C# 宿主 LauncherHost.cs 与 web 前端按此渲染）──
// promptKind：desktop-upgrade 场景 B 第一段（升桌面确认）/ content-sync 场景 A（内容同步确认）/
// completion-sync 场景 B 第二段（桌面已升、确认补齐 sync）/ exit-confirm（退出确认——协议预留位）
export type PromptKind = 'desktop-upgrade' | 'content-sync' | 'completion-sync' | 'exit-confirm';

export type GuiCommand =
  // 步骤文案下发（flow.ts STEPS 单一来源）+ 登录方式列表（登录面板按此渲染组件位，本期恒 ['password']）
  | { type: 'init'; labels: string[]; loginMethods: string[] }
  | { type: 'progress'; stepIndex: number; state: 'running' | 'done'; message: string }
  | { type: 'login-error'; message: string } // 回登录表单 + 红字错误
  | { type: 'error'; stepIndex: number; message: string } // 编排面板失败呈现 + 重试按钮
  | { type: 'success'; message: string }
  | {
      type: 'prompt';
      promptKind: PromptKind;
      title: string;
      message: string;
      acceptLabel: string;
      declineLabel: string;
    } // 覆盖面板双按钮确认（分步升级提示）
  | { type: 'prompt-close' } // 关闭覆盖面板，恢复下层视图（事件回传后由 Node 主动下发）
  | { type: 'upgrade-progress'; phase: 'download' | 'install'; percent?: number; message: string } // 桌面升级进度（download 带百分比，install 不确定进度）
  | { type: 'notice'; message: string } // 覆盖面板单按钮提示（单线供给等文案）
  | { type: 'check-update-done'; message: string } // 手动检查收尾：回登录窗复位 busy + 中性结果文案
  | { type: 'close' }; // Node 主动关窗（成功后自动关闭）

export type GuiEvent =
  | { event: 'ready' } // 窗体已显示，可下发 init
  | { event: 'login'; username: string; password: string }
  | { event: 'check-update' } // 登录窗「检查更新」按钮（手动检查更新入口——Node 侧 manualCheck）
  | { event: 'retry' }
  | { event: 'prompt-accept'; promptKind: PromptKind }
  | { event: 'prompt-decline'; promptKind: PromptKind }
  | { event: 'notice-ack' }
  | { event: 'closed' }; // 用户关窗（或宿主进程退出兜底）——主进程应随之退出

export interface LauncherGuiCallbacks {
  onReady?: () => void;
  onLogin?: (username: string, password: string) => void;
  onCheckUpdate?: () => void;
  onRetry?: () => void;
  onPromptAccept?: (promptKind: PromptKind) => void;
  onPromptDecline?: (promptKind: PromptKind) => void;
  onNoticeAck?: () => void;
  onClosed?: () => void;
}

export interface LauncherGui {
  send(command: GuiCommand): void;
}

/**
 * 非 ASCII 转成 \uXXXX 转义的纯 ASCII JSON 行——宿主/前端任何解码取值下均免疫歧义
 *（\uXXXX 是 JSON 标准转义；宿主 stdin 按 UTF-8 读、ASCII 透明。传输形态沿用旧壳零改动）
 * @param command 下行指令
 * @returns 单行 ASCII JSON 文本
 */
export function serializeAsciiLine(command: GuiCommand): string {
  return JSON.stringify(command).replace(
    /[^\x20-\x7e]/g,
    (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

/**
 * stdout 行 → GuiEvent（坏行/未知事件静默忽略：哑渲染器契约下仅接受协议内事件）
 * @param line 宿主回传的单行 JSON 文本
 * @returns 协议内事件；无法解析返回 null
 */
export function parseEventLine(line: string): GuiEvent | null {
  try {
    const obj = JSON.parse(line) as Record<string, unknown>;
    switch (obj.event) {
      case 'ready':
        return { event: 'ready' };
      case 'login':
        return { event: 'login', username: String(obj.username), password: String(obj.password) };
      case 'check-update':
        return { event: 'check-update' };
      case 'retry':
        return { event: 'retry' };
      case 'prompt-accept':
      case 'prompt-decline':
        return { event: obj.event, promptKind: String(obj.promptKind) as PromptKind };
      case 'notice-ack':
        return { event: 'notice-ack' };
      case 'closed':
        return { event: 'closed' };
      default:
        return null;
    }
  } catch {
    return null;
  }
}

/**
 * 打开 GUI 窗（拉起 WebView2 宿主 host.exe 加载 Preact 单文件页；渲染细节见文件头注）
 * @param callbacks GUI 事件回调（ready/login/check-update/retry/prompt/notice/closed）
 * @returns GUI 发送句柄（send：向渲染窗下发指令）
 * @throws Error 非 Windows 平台（GUI 仅支持 Windows）；dev 形态宿主/前端产物缺失（附构建指引）
 */
export function openLauncherGui(callbacks: LauncherGuiCallbacks): LauncherGui {
  if (process.platform !== 'win32') {
    throw new Error('企业启动器 GUI 仅支持 Windows（WebView2 渲染）。');
  }
  const { hostExe, pageDir, cleanupDir } = resolveGuiRuntime();
  // WebView2 Runtime 在场闸门：资产校验后、spawn 前（先资产后 Runtime——dev 资产缺失的构建
  // 指引报错优先呈现，不被 Runtime 引导掩盖；缺失时该函数弹窗引导安装并 process.exit，不返回）
  ensureWebview2Runtime();
  // windowsHide:false 沿用实测铁律（CREATE_NO_WINDOW 曾致 WinForms 窗体静默不可见）；
  // host.exe 为 GUI 子系统（/target:winexe）本无控制台可藏，取与旧壳一致的 false。
  const child = spawn(hostExe, [pageDir], {
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: false,
  });
  const cleanupTemp = () => {
    if (!cleanupDir) return;
    // exe 运行中删其所在目录必 EBUSY/EPERM（可执行映像被锁）：kill 已发但退出异步，
    // best-effort 重试兜竞态；仍失败即留孤儿目录（目录含 PID 不互踩并发实例，tmp 语义可接受）
    try {
      rmSync(cleanupDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 120 });
    } catch {
      /* 宿主尚未退出：孤儿残留属 tmp 语义，系统清理 */
    }
  };

  let closedNotified = false;
  const notifyClosed = () => {
    if (closedNotified) return;
    closedNotified = true;
    // 收尾关闭：stdin EOF → 宿主放行关窗（跳过 busy 确认、不回传 closed）并自然退出，
    // 防 stdin 读线程滞留挂死成孤儿进程；kill 兜底崩溃/挂死路径。busy 确认退出场景用户已被
    // 警示"下次登录自动重新配置"（sync 幂等修复），强杀无副作用。
    try {
      child.stdin.end();
    } catch {
      /* stdin 已关闭 */
    }
    child.kill();
    cleanupTemp(); // 宿主已退出/将杀：临时提取目录使命完成
    callbacks.onClosed?.();
  };

  // stdout 按行解析（宿主 StreamWriter UTF-8 无 BOM 直写管道；页面事件经 WebMessageAsJson 原文转发）
  let buffer = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    buffer += chunk;
    let idx: number;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line) continue;
      const event = parseEventLine(line);
      if (!event) continue;
      if (event.event === 'ready') callbacks.onReady?.();
      else if (event.event === 'login') callbacks.onLogin?.(event.username, event.password);
      else if (event.event === 'check-update') callbacks.onCheckUpdate?.();
      else if (event.event === 'retry') callbacks.onRetry?.();
      else if (event.event === 'prompt-accept') callbacks.onPromptAccept?.(event.promptKind);
      else if (event.event === 'prompt-decline') callbacks.onPromptDecline?.(event.promptKind);
      else if (event.event === 'notice-ack') callbacks.onNoticeAck?.();
      else if (event.event === 'closed') notifyClosed();
    }
  });
  // 宿主进程退出兜底（用户直接杀窗/渲染器崩溃）：主进程必须随之退出，不能留无窗后台进程
  child.on('exit', notifyClosed);
  child.on('error', () => {
    // 极罕见（host.exe 提取损坏/被杀软隔离）：GUI 程序给弹窗而非无声死
    cleanupTemp();
    showFatalBox('启动界面失败，请重新打开。若仍然失败，请联系管理员。');
    process.exit(1);
  });

  const send = (command: GuiCommand): void => {
    if (closedNotified || child.stdin.destroyed) return;
    child.stdin.write(serializeAsciiLine(command) + '\n');
    if (command.type === 'close') {
      // 宿主消费 close 指令：直接关窗、不回传 closed，进程退出经 exit 事件兜底 notifyClosed；
      // 半关闭 stdin → 宿主读线程得 EOF 放行退出——不留 EOF 则宿主滞留成孤儿（防孤儿语义沿用旧壳）
      child.stdin.end();
    }
  };
  return { send };
}

// SEA 内嵌资产键（构建期经 sea-config assets 注入，键契约见迁移 spec；消费端唯一事实源）：
// 五文件平铺同目录——host.exe 与两托管程序集必须同目录（.NET Framework 按应用目录探测程序集），
// WebView2Loader.dll（native 加载器）同规则，index.html 即页面目录入口（宿主命令行契约）。
const SEA_GUI_ASSETS = [
  'launcher-gui/index.html',
  'launcher-gui/host.exe',
  'launcher-gui/Microsoft.Web.WebView2.Core.dll',
  'launcher-gui/Microsoft.Web.WebView2.WinForms.dll',
  'launcher-gui/WebView2Loader.dll',
] as const;

/**
 * 解析 GUI 运行形态（宿主路径 + 页面目录 + 收尾清理对象）
 * - dev/tsx（!isSea()）：源码树产物零拷贝直用——host/host.exe + web/dist/；
 * - SEA 单文件：getRawAsset 逐键提取五资产至 tmpdir 下 PID 目录，从该目录拉起宿主。
 * @returns hostExe 宿主 exe 绝对路径 / pageDir 页面目录绝对路径 / cleanupDir 收尾清理目录（dev 无临时产物为 null）
 * @throws Error dev 形态宿主或前端产物缺失（附构建指引）
 */
function resolveGuiRuntime(): { hostExe: string; pageDir: string; cleanupDir: string | null } {
  if (!isSea()) {
    // 惰性求值铁律：esbuild CJS bundle 下 import.meta.url 被替换为 undefined，顶层求值会在
    // SEA 构建产物模块加载即抛 Invalid URL——new URL(..., import.meta.url) 只能活在 dev 分支内。
    const hostExe = fileURLToPath(new URL('../../host/host.exe', import.meta.url));
    const pageDir = fileURLToPath(new URL('../../web/dist/', import.meta.url));
    if (!existsSync(hostExe) || !existsSync(join(pageDir, 'index.html'))) {
      throw new Error(
        `启动器 GUI 资产缺失（host.exe：${hostExe}；页面：${join(pageDir, 'index.html')}）。` +
          '请先在 packages/client-shell 下构建宿主与前端：powershell -File host/build.ps1、pnpm build:web。',
      );
    }
    return { hostExe, pageDir, cleanupDir: null };
  }
  // SEA 提取目录：tmp 下含 PID（并发实例不互踩；进程被强杀时的孤儿残留属 tmp 语义，系统清理，无害）
  const dir = join(tmpdir(), `dsh-enterprise-launcher-${process.pid}`);
  mkdirSync(dir, { recursive: true });
  for (const key of SEA_GUI_ASSETS) {
    // Buffer.from(ArrayBuffer) 零拷贝视图落盘（getRawAsset 返回注入区原内存——只读，勿写回）
    writeFileSync(join(dir, basename(key)), Buffer.from(getRawAsset(key)));
  }
  return { hostExe: join(dir, 'host.exe'), pageDir: dir, cleanupDir: dir };
}

/**
 * 启动前置致命错误弹窗（如 config 缺失指引重装）——GUI 程序无控制台，静默退出等于黑盒
 *（-Command 通道：命令行 CreateProcessW 宽字符直传，中文无编码问题；单引号内 ' 翻倍转义）
 * @param message 弹窗错误文案
 */
export function showFatalBox(message: string): void {
  if (process.platform !== 'win32') {
    console.error(message);
    return;
  }
  const ps = message.replaceAll("'", "''");
  spawnSyncMessageBox(ps);
}

/** 同步弹模态 MessageBox（等待用户响应，避免主进程先于弹窗退出） */
function spawnSyncMessageBox(escapedMessage: string): void {
  // 模态 MessageBox：脚本等用户点掉再退出（同步；spawn detached 会让用户看到窗但主进程先死——可接受，
  // 但同步更确定，避免单文件打包形态下主进程退出连带清理）。powershell.exe 同步等待 ≤ 用户响应。
  const child = spawn(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-WindowStyle',
      'Hidden',
      '-Command',
      `Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.MessageBox]::Show('${escapedMessage}', 'DeepSeek Harness 企业版', [System.Windows.Forms.MessageBoxButtons]::OK, [System.Windows.Forms.MessageBoxIcon]::Error)`,
    ],
    { stdio: 'ignore', windowsHide: false }, // 同 openLauncherGui：windowsHide:true 下 MessageBox 也不可见
  );
  child.on('error', () => console.error(escapedMessage)); // powershell 不可用兜底走 console
}
