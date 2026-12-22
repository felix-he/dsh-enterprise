/**
 * @file WebView2 Runtime 检测与安装引导
 * @desc GUI 宿主（WinForms + WebView2 控件）依赖 Evergreen Runtime（机器级共享组件，
 *   Win11 默认自带、Win10 部分机器缺失）。拉起宿主前同步多查注册表（per-user HKCU +
 *   per-machine HKLM 双视图，同一固定 GUID）；在场零交互放行，缺失时 YesNo 弹窗引导
 *   安装官方在线安装器：确认 → 打开默认浏览器 + 提示装完重启启动器 → 退出；取消 →
 *   错误弹窗明确原因 + 非零退出。全程只读注册表与打开 URL，无任何本地状态写入
 *   （不进半配置态）；失败路径 = 清晰报错 + 退出，不挂起不重试，selfupdate 自举
 *   更新链不感知本模块。
 * @author felix-he
 */
import { spawnSync } from 'node:child_process';

// 检测枝（三查，任一命中即在场）：per-user（HKCU，无 WOW64 重定向，单查即全）+
// per-machine 双视图——Evergreen 安装器是 32 位进程，HKLM 键经 WOW64 重定向落在
// WOW6432Node（32 位视图，标准落点：本机 Win11 实测 64 位视图下无此键，只查 64 位视图
// 会把在场 Runtime 误判缺失、破坏"Win11 零交互"铁律）；64 位视图保留兜底（防未来安装器
// 转 64 位写入的极端形态）。pv=0.0.0.0 是安装中断的占位标记，视为缺失。
const RUNTIME_KEY_TAIL = 'Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';

export type RegHive = 'HKCU' | 'HKLM32' | 'HKLM64';

/** 各检测枝的 reg query 完整键路径（32 位视图显式走 WOW6432Node，行为与 reg.exe 版本无关） */
const HIVE_KEYS: Record<RegHive, string> = {
  HKCU: `HKCU\\Software\\${RUNTIME_KEY_TAIL}`,
  HKLM32: `HKLM\\SOFTWARE\\WOW6432Node\\${RUNTIME_KEY_TAIL}`,
  HKLM64: `HKLM\\SOFTWARE\\${RUNTIME_KEY_TAIL}`,
};

// Evergreen 在线安装器官方固定链接（Microsoft 长期稳定的 fwlink；默认浏览器打开即可，无需静默参数）
const BOOTSTRAPPER_URL = 'https://go.microsoft.com/fwlink/?linkid=2124703';

export interface RegQueryResult {
  status: number; // reg.exe 退出码（0 = 键与值均存在；1 = 键或值不存在）
  stdout: string; // reg.exe 标准输出原文本
}

/** 注册表查询抽象（检测枝 → reg query 结果；注入式：单元测试桩替真实 reg.exe，不触真实注册表） */
export type RegQuery = (hive: RegHive) => RegQueryResult;

/**
 * 解析 `reg query <key> /v pv` 的标准输出，提取 pv 值
 * @param stdout reg.exe 标准输出（成功形态：键名行 + "    pv    REG_SZ    130.0.2849.80"）
 * @returns pv 值（如 '130.0.2849.80'）；输出畸形（无 pv 行 / 非 REG_SZ 类型）返回 null
 */
export function parseRegPvValue(stdout: string): string | null {
  // \s 覆盖 \r（reg.exe CRLF 行尾，(\S+)\s*$ 吸收回车）；i 容值名大小写漂移；m 逐行匹配
  const m = /^\s*pv\s+REG_SZ\s+(\S+)\s*$/im.exec(stdout);
  return m?.[1] ?? null;
}

/**
 * 真实 reg 查询实现（spawnSync：openLauncherGui 是同步函数，检测必须同步。
 * reg.exe 是纯控制台程序无窗体，windowsHide:true 防黑窗闪烁——与弹窗通道的 false 不冲突：
 * CREATE_NO_WINDOW 铁律只针对承载 WinForms 窗体的 powershell 进程）
 */
function queryRegPv(hive: RegHive): RegQueryResult {
  const res = spawnSync('reg.exe', ['query', HIVE_KEYS[hive], '/v', 'pv'], {
    stdio: ['ignore', 'pipe', 'ignore'], // stderr 为本地化错误文案（GBK），不解析——退出码即判据
    windowsHide: true,
    encoding: 'utf8', // pv / REG_SZ / 版本号均 ASCII：OEM 代码页与 UTF-8 对 ASCII 透明
  });
  return { status: res.status ?? -1, stdout: res.stdout ?? '' };
}

export interface Webview2RuntimeState {
  present: boolean;
  version: string | null; // 命中枝的 pv（检测观测值，供诊断）
}

/**
 * 多查 Evergreen Runtime 在场性：HKCU（per-user）→ HKLM32（per-machine 标准落点）→
 * HKLM64（兜底）短路判定
 * @param query 注册表查询实现（默认真实 reg.exe；测试注入桩）
 * @returns present = 任一枝命中且 pv 非 0.0.0.0
 */
export function detectWebview2Runtime(query: RegQuery = queryRegPv): Webview2RuntimeState {
  for (const hive of ['HKCU', 'HKLM32', 'HKLM64'] as const) {
    const { status, stdout } = query(hive);
    if (status !== 0) continue; // 键/值不存在（exit 1）或 reg.exe 自身异常：该枝视为缺失
    const pv = parseRegPvValue(stdout);
    if (pv && pv !== '0.0.0.0') return { present: true, version: pv };
  }
  return { present: false, version: null };
}

/**
 * Runtime 在场闸门（gui.ts 拉起宿主前调用）：在场零交互放行；缺失引导安装。
 * 引导路径只读注册表 + 打开 URL + 弹窗，无本地状态写入；两条出口都直接 process.exit
 * （此时宿主尚未 spawn、无子进程与临时目录需清理，退出即干净收场，不挂起不重试）：
 * - 用户确认 → 打开官方在线安装器 + 提示装完重启启动器 → exit(0)（引导流程完成，非失败）
 * - 用户取消 → 错误弹窗明确 GUI 无法启动的原因 → exit(1)（取消路径非零，任务契约）
 */
export function ensureWebview2Runtime(): void {
  if (detectWebview2Runtime().present) return; // Win11 默认自带：无任何额外 UI
  const install = showYesNoBox(
    '启动图形界面需要安装 Microsoft Edge WebView2 运行时（约 2 分钟，一次安装全局生效）。\n\n是否现在打开官方下载页进行安装？',
  );
  if (!install) {
    showOkBox(
      '企业启动器图形界面无法启动：缺少 Microsoft Edge WebView2 运行时，且您取消了安装。\n\n请重新启动启动器并选择安装，或联系管理员。',
      'error',
    );
    process.exit(1);
  }
  // Start-Process 走 shell 关联拉起默认浏览器（浏览器为独立进程）；URL 纯 ASCII 无转义问题
  spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', `Start-Process '${BOOTSTRAPPER_URL}'`],
    { stdio: 'ignore', windowsHide: false }, // 同 gui.ts 实测铁律：CREATE_NO_WINDOW 通道下窗体类调用不可靠
  );
  showOkBox('已在浏览器打开 Microsoft Edge WebView2 安装页。\n\n请完成安装后重新启动启动器。', 'information');
  process.exit(0);
}

// ── 同步弹窗（powershell MessageBox 通道；与 gui.ts showFatalBox 同形态。YesNo 需同步取回
//    用户响应决定分支，故本模块独立实现同步版，不 import gui.ts——避免 gui ↔ runtime 循环依赖）──

/** powershell MessageBox 按钮枚举（System.Windows.Forms.MessageBoxButtons） */
const PS_BUTTONS = { yesNo: 'YesNo', ok: 'OK' } as const;
/** powershell MessageBox 图标枚举（System.Windows.Forms.MessageBoxIcon） */
const PS_ICONS = { warning: 'Warning', error: 'Error', information: 'Information' } as const;

/**
 * 同步弹模态 MessageBox 并取回用户响应（spawnSync 等待用户点掉，避免主进程先于弹窗退出）
 * @param message 弹窗文案
 * @param buttons 按钮组合
 * @param icon 图标
 * @returns YesNo 场景用户是否点了 Yes；OK 场景恒 false（无分支语义）
 */
function showSyncBox(message: string, buttons: keyof typeof PS_BUTTONS, icon: keyof typeof PS_ICONS): boolean {
  // -Command 通道命令行 CreateProcessW 宽字符直传，中文无编码问题；单引号内 ' 翻倍转义（同 gui.ts）
  const ps = message.replaceAll("'", "''");
  const res = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-WindowStyle',
      'Hidden',
      '-Command',
      `Add-Type -AssemblyName System.Windows.Forms; [int][System.Windows.Forms.MessageBox]::Show('${ps}', 'DeepSeek Harness 企业版', [System.Windows.Forms.MessageBoxButtons]::${PS_BUTTONS[buttons]}, [System.Windows.Forms.MessageBoxIcon]::${PS_ICONS[icon]})`,
    ],
    { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: false, encoding: 'utf8' },
  );
  if (res.error) {
    console.error(message); // powershell 不可用兜底走 console（同 gui.ts）
    return false;
  }
  return (res.stdout ?? '').trim() === '6'; // DialogResult.Yes=6 / No=7（数字输出，ASCII 无编码歧义）
}

/** YesNo 确认弹窗（Warning 图标）：用户是否确认 */
function showYesNoBox(message: string): boolean {
  return showSyncBox(message, 'yesNo', 'warning');
}

/** 单按钮提示/错误弹窗（同步等待用户点掉再返回） */
function showOkBox(message: string, icon: 'information' | 'error'): void {
  showSyncBox(message, 'ok', icon);
}
