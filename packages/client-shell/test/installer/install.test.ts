// 包装安装器测试：NSIS 参数契约、编排全链（执行器/探测器注入桩——不触发真实安装）、
// 引导集物化契约、凭据零落包断言、注册表解析纯函数（真机实测输出形态）、快捷方式实建。
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  assertNoCredentials,
  loadPackageBootstrap,
  PACKAGE_BOOTSTRAP_FIELDS,
  PKG_BOOTSTRAP_FILE,
  PKG_LAUNCHER_ENTRY,
  PKG_OFFICIAL_DIR,
} from '../../src/installer/contract.js';
import {
  extractRegistryKeys,
  installRootFromDisplayIcon,
  parseRegistryValue,
} from '../../src/installer/detect.js';
import {
  deployLauncherExe,
  installOfficialSilently,
  runEnterpriseInstall,
} from '../../src/installer/orchestrate.js';
import { createShortcut } from '../../src/installer/shortcut.js';

const DEFAULT_OFFICIAL_FILE = 'deepseek-harness-0.2.1-rc.2-win-x64.exe';

// 每用例独立临时目录（package/shell/launcher 三位一体，互不串扰）
let dirs: string[] = [];
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'dsh-installer-test-'));
  dirs.push(d);
  return d;
}
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs = [];
});

// 企业包 payload 夹具（contract.ts 布局契约）
function buildPackage(
  parent: string,
  bootstrap: Record<string, unknown> = {
    serverUrl: 'http://dsh.example.com',
    desktopVersion: '0.2.1-rc.2',
    officialSetupFile: DEFAULT_OFFICIAL_FILE,
  },
): string {
  const pkg = join(parent, 'payload');
  mkdirSync(join(pkg, PKG_OFFICIAL_DIR), { recursive: true });
  writeFileSync(join(pkg, PKG_LAUNCHER_ENTRY), 'launcher-entry');
  writeFileSync(join(pkg, PKG_OFFICIAL_DIR, DEFAULT_OFFICIAL_FILE), 'official-exe-stub');
  writeFileSync(join(pkg, PKG_BOOTSTRAP_FILE), JSON.stringify(bootstrap));
  return pkg;
}

const STUB_DESKTOP = {
  desktopExePath: 'C:\\Stub Programs\\DeepSeek Harness\\DeepSeek Harness.exe',
  desktopRuntimeJson:
    'C:\\Stub Programs\\DeepSeek Harness\\resources\\runtime\\primary-runtime\\runtime.json',
};

describe('NSIS 静默安装参数契约', () => {
  it('默认仅 /S（官方 per-user 默认语义，不传 /D）', async () => {
    const calls: [string, string[]][] = [];
    await installOfficialSilently('stub.exe', undefined, async (exe, args) => {
      calls.push([exe, args]);
      return 0;
    });
    expect(calls).toEqual([['stub.exe', ['/S']]]);
  });

  it('指定 installDir → /S 后 /D=<dir> 为最后参数且值不含引号（含空格亦然）', async () => {
    const calls: [string, string[]][] = [];
    await installOfficialSilently('stub.exe', 'D:\\My Apps\\DSH', async (exe, args) => {
      calls.push([exe, args]);
      return 0;
    });
    expect(calls).toEqual([['stub.exe', ['/S', '/D=D:\\My Apps\\DSH']]]);
  });

  it('非零退出码 → 显式失败', async () => {
    await expect(installOfficialSilently('stub.exe', undefined, async () => 2)).rejects.toThrow(
      '退出码 2',
    );
  });
});

describe('runEnterpriseInstall 编排全链（注入桩）', () => {
  it('全链：/S 静默 → 启动器部署 → 引导集物化（config/home/锚）', async () => {
    const parent = tempDir();
    const pkg = buildPackage(parent);
    const shellDir = join(parent, 'shell');
    const launcherDir = join(parent, 'target-launcher');
    const calls: [string, string[]][] = [];
    const officialPath = join(pkg, PKG_OFFICIAL_DIR, DEFAULT_OFFICIAL_FILE);

    const result = await runEnterpriseInstall({
      packageDir: pkg,
      shellDir,
      launcherDir,
      execSetup: async (exe, args) => {
        calls.push([exe, args]);
        return 0;
      },
      detector: () => STUB_DESKTOP,
      shortcut: false,
    });

    expect(calls).toEqual([[officialPath, ['/S']]]);
    expect(result.launcherDir).toBe(launcherDir);
    // config.json：与 loadConfig 完全兼容（serverUrl 归编 + 探测路径），LF 行尾
    expect(JSON.parse(readFileSync(result.configPath, 'utf8'))).toEqual({
      serverUrl: 'http://dsh.example.com',
      desktopExePath: STUB_DESKTOP.desktopExePath,
      desktopRuntimeJson: STUB_DESKTOP.desktopRuntimeJson,
    });
    expect(readFileSync(result.configPath, 'utf8').endsWith('\n')).toBe(true);
    expect(readFileSync(result.configPath, 'utf8').includes('\r')).toBe(false);
    // DSH_HOME 骨架：空目录（内容一律登录后 sync 物化）
    expect(existsSync(result.homeDir)).toBe(true);
    expect(readdirSync(result.homeDir)).toEqual([]);
    // 桌面版本锚（独立于 home/build-manifest.json——sync 所有物不在此预置）
    expect(JSON.parse(readFileSync(result.anchorPath, 'utf8'))).toEqual({
      desktopVersion: '0.2.1-rc.2',
    });
    // 启动器文件集合已部署
    expect(readFileSync(join(launcherDir, PKG_LAUNCHER_ENTRY), 'utf8')).toBe('launcher-entry');
  });

  it('启动器部署目录重建：旧版残留清除、新版单文件就位', () => {
    const parent = tempDir();
    const pkg = buildPackage(parent);
    const toDir = join(parent, 'target');
    mkdirSync(join(toDir, 'stale-from-old'), { recursive: true });
    writeFileSync(join(pkg, PKG_LAUNCHER_ENTRY), 'launcher-v2');
    deployLauncherExe(join(pkg, PKG_LAUNCHER_ENTRY), toDir);
    expect(existsSync(join(toDir, 'stale-from-old'))).toBe(false);
    expect(readFileSync(join(toDir, PKG_LAUNCHER_ENTRY), 'utf8')).toBe('launcher-v2');
  });

  it('探测失败 → 保留既有 config 的桌面路径（手填自定义位置不被清空），serverUrl 仍归编', async () => {
    const parent = tempDir();
    const pkg = buildPackage(parent, {
      serverUrl: 'http://dsh.example.com',
      desktopVersion: '0.3.0',
      officialSetupFile: DEFAULT_OFFICIAL_FILE,
    });
    const shellDir = join(parent, 'shell');
    mkdirSync(shellDir, { recursive: true });
    writeFileSync(
      join(shellDir, 'config.json'),
      JSON.stringify({
        serverUrl: 'http://old.example.com',
        desktopExePath: 'D:\\Custom\\DeepSeek Harness.exe',
        desktopRuntimeJson: 'D:\\Custom\\runtime.json',
      }),
    );
    await runEnterpriseInstall({
      packageDir: pkg,
      shellDir,
      launcherDir: join(parent, 'target'),
      execSetup: async () => 0,
      detector: () => null,
      shortcut: false,
    });
    expect(JSON.parse(readFileSync(join(shellDir, 'config.json'), 'utf8'))).toEqual({
      serverUrl: 'http://dsh.example.com',
      desktopExePath: 'D:\\Custom\\DeepSeek Harness.exe',
      desktopRuntimeJson: 'D:\\Custom\\runtime.json',
    });
  });

  it('skipSetup：不执行官方安装器（setupExitCode=null），其余步骤照常', async () => {
    const parent = tempDir();
    const pkg = buildPackage(parent);
    const calls: [string, string[]][] = [];
    const result = await runEnterpriseInstall({
      packageDir: pkg,
      shellDir: join(parent, 'shell'),
      launcherDir: join(parent, 'target'),
      skipSetup: true,
      execSetup: async (exe, args) => {
        calls.push([exe, args]);
        return 0;
      },
      detector: () => STUB_DESKTOP,
      shortcut: false,
    });
    expect(calls).toEqual([]);
    expect(result.setupExitCode).toBeNull();
  });
});

describe('凭据零落包断言', () => {
  it('包内 bootstrap.json 混入凭据字段 → 拒绝物化', async () => {
    const parent = tempDir();
    const pkg = buildPackage(parent, {
      serverUrl: 'http://dsh.example.com',
      desktopVersion: '0.2.1-rc.2',
      officialSetupFile: DEFAULT_OFFICIAL_FILE,
      apiKey: 'sk-secret',
    });
    await expect(
      runEnterpriseInstall({
        packageDir: pkg,
        shellDir: join(parent, 'shell'),
        launcherDir: join(parent, 'target'),
        execSetup: async () => 0,
        detector: () => null,
        shortcut: false,
      }),
    ).rejects.toThrow('凭据零落包铁律');
  });

  it('白名单外普通字段同样拒绝（烙包内容限最小引导集）', () => {
    expect(() =>
      assertNoCredentials(
        ['serverUrl', 'desktopVersion', 'expertProfile'],
        PACKAGE_BOOTSTRAP_FIELDS,
      ),
    ).toThrow('不在最小引导集白名单');
    expect(() =>
      assertNoCredentials(
        ['serverUrl', 'desktopVersion', 'officialSetupFile'],
        PACKAGE_BOOTSTRAP_FIELDS,
      ),
    ).not.toThrow();
  });

  it('合法 bootstrap.json 读取：三字段', () => {
    const parent = tempDir();
    const pkg = buildPackage(parent);
    expect(loadPackageBootstrap(pkg)).toEqual({
      serverUrl: 'http://dsh.example.com',
      desktopVersion: '0.2.1-rc.2',
      officialSetupFile: DEFAULT_OFFICIAL_FILE,
    });
  });
});

describe('注册表解析纯函数（真机实测输出形态）', () => {
  // 形态取自演练机只读核实：InstallLocation / DisplayIcon / GUID 键 + 中文尾行
  const SEARCH_OUTPUT = [
    '',
    'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\1bf39983-50d0-5fe0-9ef4-cece76f67c5e',
    '    DisplayName    REG_SZ    DeepSeek Harness 0.2.1-rc.3',
    '',
    '匹配项数: 1',
    '',
  ].join('\r\n');
  const KEY_OUTPUT = [
    'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\1bf39983-50d0-5fe0-9ef4-cece76f67c5e',
    '    DisplayName    REG_SZ    DeepSeek Harness 0.2.1-rc.3',
    '    DisplayIcon    REG_SZ    D:\\Programs\\DeepSeek Harness\\DeepSeek Harness.exe,0',
    '    InstallLocation    REG_SZ    D:\\Programs\\DeepSeek Harness',
    '',
  ].join('\r\n');

  it('extractRegistryKeys：HKEY_ 行、剔除中文尾行', () => {
    expect(extractRegistryKeys(SEARCH_OUTPUT)).toEqual([
      'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\1bf39983-50d0-5fe0-9ef4-cece76f67c5e',
    ]);
  });

  it('parseRegistryValue：InstallLocation 与 DisplayIcon', () => {
    expect(parseRegistryValue(KEY_OUTPUT, 'InstallLocation')).toBe(
      'D:\\Programs\\DeepSeek Harness',
    );
    expect(parseRegistryValue(KEY_OUTPUT, 'DisplayIcon')).toBe(
      'D:\\Programs\\DeepSeek Harness\\DeepSeek Harness.exe,0',
    );
    expect(parseRegistryValue(KEY_OUTPUT, 'NoSuchValue')).toBeNull();
  });

  it('installRootFromDisplayIcon：去 ,0 后缀取目录；引号形态与 .ico 甄别', () => {
    expect(
      installRootFromDisplayIcon('D:\\Programs\\DeepSeek Harness\\DeepSeek Harness.exe,0'),
    ).toBe('D:\\Programs\\DeepSeek Harness');
    expect(
      installRootFromDisplayIcon('"C:\\Program Files\\DeepSeek Harness\\DeepSeek Harness.exe",0'),
    ).toBe('C:\\Program Files\\DeepSeek Harness');
    expect(installRootFromDisplayIcon('C:\\Users\\x\\App\\plugin.ico')).toBeNull(); // 同名 Web App 注册项甄别
  });
});

describe('快捷方式（win32 实建 .lnk）', () => {
  it.skipIf(process.platform !== 'win32')('含空格路径实建并回读 TargetPath（转义正确性）', () => {
    const parent = tempDir();
    const lnkPath = join(parent, 'DeepSeek Harness 企业版.lnk');
    const target = join(parent, 'DeepSeek Harness Enterprise');
    mkdirSync(target, { recursive: true });
    const targetExe = join(target, PKG_LAUNCHER_ENTRY);
    writeFileSync(targetExe, 'stub');
    createShortcut(lnkPath, targetExe, target, 'DSH 企业版入口');
    expect(existsSync(lnkPath)).toBe(true);
    // 回读 TargetPath 验证 PS 单引号转义（路径含空格未破坏字面量）
    const r = spawnSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `(New-Object -ComObject WScript.Shell).CreateShortcut('${lnkPath.replaceAll("'", "''")}').TargetPath`,
      ],
      { encoding: 'utf8' },
    );
    expect(r.stdout.trim()).toBe(targetExe);
  });
});
