/**
 * @file 本机 DSH 桌面安装位置探测
 * @desc 标准候选位（config.ts detectDesktop）→ 卸载注册表兜底。注册表兜底的必要性：
 *   官方版归编场景——机器既有自定义位置安装（实证：演练机 D:\Programs\DeepSeek Harness，
 *   非标准候选位），NSIS 覆盖安装按注册表原位置就地进行；探测不到则 config.json 落空路径、
 *   loadConfig 拒载，故必须兜底。注册表契约（electron-builder NSIS，真机只读核实）：
 *   键：HKCU/HKLM\Software\Microsoft\Windows\CurrentVersion\Uninstall\<GUID>（GUID 不可硬编码，
 *   按 DisplayName 数据匹配枚举）；值：DisplayName REG_SZ "DeepSeek Harness <version>"；
 *   InstallLocation REG_SZ <安装目录>；DisplayIcon REG_SZ <exe>,0
 * @author felix-he
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { win32 } from 'node:path';
import { desktopPathsFromInstallRoot, detectDesktop, type ShellConfig } from '../config.js';

const UNINSTALL_ROOTS = [
  'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  'HKLM\\Software\\Wow6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
];
const PRODUCT_MATCH = 'DeepSeek Harness';

export type DesktopPaths = Pick<ShellConfig, 'desktopExePath' | 'desktopRuntimeJson'>;

/**
 * reg query /s /f /d 输出中提取命中的键名行（形如 HKEY_CURRENT_USER\...；本地化无关——
 * 仅匹配 HKEY_ 前缀，规避中文区域输出的「匹配项数」尾行）
 * @param output reg 命令原始输出
 * @returns 命中的注册表键名列表
 */
export function extractRegistryKeys(output: string): string[] {
  return output
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^HKEY_\S+$/i.test(l));
}

/**
 * reg query /v 输出中提取单值（"名称    REG_SZ    值"行；类型码 REG_SZ 恒为英文，本地化无关）
 * @param output reg 命令原始输出
 * @param name 值名称（如 InstallLocation）
 * @returns 值文本；未命中返回 null
 */
export function parseRegistryValue(output: string, name: string): string | null {
  for (const line of output.split('\n')) {
    const m = line.trim().match(new RegExp(`^${name}\\s+REG_(?:SZ|EXPAND_SZ)\\s+(.*)$`, 'i'));
    if (m) return m[1]!.trim();
  }
  return null;
}

/**
 * DisplayIcon（"D:\...\DeepSeek Harness.exe,0"，可能带引号）→ 安装根目录；非 exe 形态返回 null
 * （真机实测存在同 DisplayName 前缀的 Chrome Web App 注册项，其 DisplayIcon 为 .ico——须甄别）
 * @param icon DisplayIcon 值文本
 * @returns 安装根目录；非 exe 形态返回 null
 */
export function installRootFromDisplayIcon(icon: string): string | null {
  // 先剥 ",0" 图标索引后缀、再剥首尾引号（带引号形态为 "...exe",0——顺序颠倒会让引号残留在 .exe 判定之后）
  const exe = icon.trim().replace(/,\d+$/, '').replace(/^"|"$/g, '');
  if (!exe.toLowerCase().endsWith('.exe')) return null;
  // DisplayIcon 始终是 Windows 路径；在非 win32 上不能用当前平台的 dirname
  return win32.dirname(exe);
}

/** reg.exe 查询（非零退出码/调用失败返回 null） */
function reg(args: string[]): string | null {
  const r = spawnSync('reg.exe', args, { encoding: 'utf8', windowsHide: true });
  return r.status === 0 ? r.stdout : null;
}

/**
 * 卸载注册表兜底：DisplayName 数据匹配枚举键 → InstallLocation（其次 DisplayIcon）→ 校验 exe 存在
 * @returns 命中的桌面路径；未命中返回 null
 */
function detectFromRegistry(): DesktopPaths | null {
  for (const root of UNINSTALL_ROOTS) {
    const search = reg(['query', root, '/s', '/f', PRODUCT_MATCH, '/d']);
    if (!search) continue;
    for (const key of extractRegistryKeys(search)) {
      const values = reg(['query', key]);
      if (!values) continue;
      const iconRoot = (() => {
        const icon = parseRegistryValue(values, 'DisplayIcon');
        return icon === null ? null : installRootFromDisplayIcon(icon);
      })();
      const location = parseRegistryValue(values, 'InstallLocation') ?? iconRoot;
      if (!location) continue;
      const paths = desktopPathsFromInstallRoot(location);
      if (existsSync(paths.desktopExePath)) return paths; // 过滤同名 Web App / 残留卸载项
    }
  }
  return null;
}

/**
 * 总入口：标准候选位 → 注册表兜底（均未命中返回 null，由编排层保留既有 config 值）
 * @returns 本机桌面安装路径；未命中返回 null
 */
export function detectInstalledDesktop(): DesktopPaths | null {
  return detectDesktop() ?? detectFromRegistry();
}
