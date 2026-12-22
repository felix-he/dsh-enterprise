/**
 * @file Windows .lnk 快捷方式创建
 * @desc powershell.exe 调 WScript.Shell COM（系统内建，零 npm 依赖——包装安装器约束：
 *   轻量实现，不引入重依赖）。[Environment]::GetFolderPath('Desktop') 解析桌面真实位置
 *   （含 OneDrive 重定向等非标准布局），比拼 %USERPROFILE%\Desktop 稳健。
 * @author felix-he
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

/** PowerShell 单引号字面量转义（内嵌单引号翻倍） */
function psQuote(s: string): string {
  return `'${s.replaceAll("'", "''")}'`;
}

/** 同步执行 PowerShell 脚本（-NoProfile -NonInteractive -Bypass；powershell.exe 不可用抛错） */
function powershell(script: string): { stdout: string; stderr: string; status: number | null } {
  const r = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
    { encoding: 'utf8', windowsHide: true },
  );
  if (r.error) throw new Error(`powershell.exe 调用失败：${r.error.message}`);
  return { stdout: r.stdout, stderr: r.stderr, status: r.status };
}

/**
 * 用户桌面目录（中文/重定向等布局差异由 .NET API 兜平）
 * @returns 桌面目录绝对路径
 * @throws Error 查询失败或结果目录不存在
 */
export function resolveDesktopDir(): string {
  const { stdout, status } = powershell("[Environment]::GetFolderPath('Desktop')");
  const dir = stdout.trim();
  if (status !== 0 || dir === '' || !existsSync(dir)) {
    throw new Error("无法定位用户桌面目录（[Environment]::GetFolderPath('Desktop')）。");
  }
  return dir;
}

/**
 * 创建/覆盖 .lnk（CreateShortcut.Save 对既有文件为覆盖语义，幂等）
 * @param lnkPath 快捷方式落盘路径
 * @param target 目标可执行文件路径
 * @param workingDir 工作目录
 * @param description 描述文案
 * @throws Error 目标不存在或创建失败
 */
export function createShortcut(
  lnkPath: string,
  target: string,
  workingDir: string,
  description: string,
): void {
  if (!existsSync(target)) throw new Error(`快捷方式目标不存在：${target}`);
  const script = [
    `$lnk = (New-Object -ComObject WScript.Shell).CreateShortcut(${psQuote(lnkPath)})`,
    `$lnk.TargetPath = ${psQuote(target)}`,
    `$lnk.WorkingDirectory = ${psQuote(workingDir)}`,
    `$lnk.Description = ${psQuote(description)}`,
    '$lnk.Save()',
  ].join('; ');
  const { stderr, status } = powershell(script);
  if (status !== 0 || !existsSync(lnkPath)) {
    throw new Error(`创建快捷方式失败（${lnkPath}）：${stderr.trim()}`);
  }
}
