/**
 * @file 企业包构建管线
 * @desc client-shell 包装安装器与启动器 → esbuild bundle（ESM→CJS 单文件，含
 *   @dsh-enterprise/shared 与 tar 等全部依赖内联）→ Node SEA（node ≥22 内建）封为免安装
 *   单文件 exe：setup-enterprise.exe（installer/main.ts）+ launcher/launcher.exe
 *   （launcher/main.ts）；zip 对外条目名分别为 setup.exe、payload/launcher.exe（见 contract.ts）。
 *   SEA 资产内嵌（构建期源码替换插件）：client-shell config.ts 在模块顶层
 *   readFileSync(new URL('./assets/public.pem', import.meta.url))——dev/tsx 形态下同目录
 *   资产成立；esbuild CJS bundle 下 import.meta.url 被替换为 undefined（new URL(…, undefined)
 *   抛 "Invalid URL"），且 SEA 单文件形态下包内亦无 exe 旁资产文件（契约布局固定四组成部分），
 *   故构建期经 onLoad 插件将该整段读取表达式替换为 PEM 字符串字面量（单一机制、零运行时补丁；
 *   源码形态变更时构建期 fail-fast）。启动器自烙版本同机制第二实例：launcher/version.ts
 *   哨兵字面量 → 实际版本 '<desktopVersion>-r<revision>'（启动器自举更新的客户端版本标识，
 *   服务端清单端点同形态）。
 *   GUI 资产内嵌（sea-config assets）：WebView2 前端单文件页与 C# 宿主五资产注入两 exe，键契约
 *   与消费端 gui.ts getRawAsset 冻结一致（见 GUI_SEA_ASSETS）；资产源产物缺失**或源指纹变化**
 *   时构建前编排补齐/重建（web/build.mjs、host/build.ps1——源码/构建脚本/vendor 变更后产物自动
 *   重编，不依赖手工预构建；两产物均被 .gitignore 排除，CI/新机 clone 后自动补齐，见
 *   ensureGuiArtifacts）。
 *   缓存：源码内容 hash（client-shell/src + shared/src + host/ + web/（即 GUI 资产面，源与产物
 *   一并纳入）+ 两 package.json）+ esbuild/node 版本不变且产物在位 → 跳过重建（exe 构建秒级，
 *   缓存只为省去每次封装的重复 SEA 拷贝/注入）；缓存目录 = DATA_DIR/desktop-packages/.build/
 *   <版本子目录>/（按自烙版本隔离，见 versionDirName）。
 *   launcher.exe 去控制台窗口：node.exe 为控制台子系统（WINDOWS_CUI），Explorer 双击启动必为
 *   其分配随进程终身的控制台窗口；launcher 目标封 exe 后将 PE Subsystem 翻转为 GUI 子系统
 *   （见 flipPeSubsystemToGui）。installer 不翻（管理员一次性运行，控制台输出可诊断）。
 *   Linux 上封装时固定路径 /opt/dsh-enterprise/win-node/node.exe 存在则作注入外壳；
 *   blob 仍由当前进程的 node 生成，两者版本必须一致。
 * @author felix-he
 */
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dataDir } from '../presets/bundle-store.js';
import type { Plugin } from 'esbuild'; // 仅类型（运行时擦除，esbuild 仍经 dynamic import 懒加载）

const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url));
const ENTRIES = {
  installer: join(repoRoot, 'packages/client-shell/src/installer/main.ts'),
  launcher: join(repoRoot, 'packages/client-shell/src/launcher/main.ts'),
} as const;
// Node SEA 资源名/哨兵保险丝（Node SEA 官方约定，postject 注入时须按此命名）
const SEA_RESOURCE = 'NODE_SEA_BLOB';
const SEA_FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';
// GUI 资产注入表（sea-config assets 官方格式 "<键>": "<绝对路径>"）：五资产平铺提取后同目录
// （.NET Framework 按应用目录探测程序集与 native 加载器），键契约与消费端 gui.ts SEA_GUI_ASSETS
// 冻结一致（单测耦合断言，漂移即红）；源取 host/ 根下运行时副本（build.ps1 自 vendor/ 拷出）与
// web/dist 单文件页——与 SEA 提取后的平铺布局同构。installer 现无 GUI 调用，但 sealSeaExe 为
// 两 exe 共用封装路径，统一注入（约 1MB/ exe 的体积差可接受，安装器后续引入 GUI 无需改构建链）
export const GUI_SEA_ASSETS = {
  'launcher-gui/index.html': join(repoRoot, 'packages/client-shell/web/dist/index.html'),
  'launcher-gui/host.exe': join(repoRoot, 'packages/client-shell/host/host.exe'),
  'launcher-gui/Microsoft.Web.WebView2.Core.dll': join(
    repoRoot,
    'packages/client-shell/host/Microsoft.Web.WebView2.Core.dll',
  ),
  'launcher-gui/Microsoft.Web.WebView2.WinForms.dll': join(
    repoRoot,
    'packages/client-shell/host/Microsoft.Web.WebView2.WinForms.dll',
  ),
  'launcher-gui/WebView2Loader.dll': join(
    repoRoot,
    'packages/client-shell/host/WebView2Loader.dll',
  ),
} as const satisfies Record<string, string>;

export interface BuiltExes {
  setupExe: string; // setup-enterprise.exe 绝对路径（构建缓存内）
  launcherExe: string; // launcher/launcher.exe 绝对路径（构建缓存内）
  cacheHit: boolean;
}

/**
 * 进程内串行锁（按自烙版本 keyed）：并发封装（多版本同时触发）不重复构建，
 * 复用同一次产物；不同 launcherVersion 各自构建——版本已入缓存指纹，跨版本复用同一次
 * 在途产物会拿到错烙版本的 exe
 */
const buildings = new Map<string, Promise<BuiltExes>>();
/**
 * 构建企业 exe（按自烙版本进程内串行去重）
 * @param launcherVersion 自烙版本（<desktopVersion>-r<revision>）
 * @returns 产物路径与 cacheHit 标记
 */
export function buildEnterpriseExes(launcherVersion: string): Promise<BuiltExes> {
  let building = buildings.get(launcherVersion);
  if (!building) {
    building = doBuild(launcherVersion).finally(() => buildings.delete(launcherVersion));
    buildings.set(launcherVersion, building);
  }
  return building;
}

/**
 * 构建产物版本子目录名：sha256 前 12 hex（路径安全字符）。版本入缓存指纹 →
 * 不同版本必然各自构建，而构建锁按版本 keyed 允许并行——若共享落点，并行构建会互踩
 * （sealSeaExe 的 copyFile/rm 操作同一路径，EPERM/EBUSY）。按版本分目录后并行构建
 * 各写各区互不干扰；同版本目录内 stamp 语义不变（.build/ 根残留属运行时产物区，
 * 不被读取，无需迁移）
 * @param launcherVersion 自烙版本
 * @returns 版本子目录名
 */
function versionDirName(launcherVersion: string): string {
  return createHash('sha256').update(launcherVersion).digest('hex').slice(0, 12);
}

/**
 * 构建主流程：缓存命中（指纹一致且产物在位）直接返回；否则 esbuild bundle →
 * SEA 封 exe → 写 stamp
 * @param launcherVersion 自烙版本
 * @returns 产物路径与 cacheHit 标记
 */
async function doBuild(launcherVersion: string): Promise<BuiltExes> {
  const buildDir = join(dataDir(), 'desktop-packages', '.build', versionDirName(launcherVersion));
  const stampPath = join(buildDir, 'stamp.json');
  const setupExe = join(buildDir, 'setup-enterprise.exe');
  const launcherExe = join(buildDir, 'launcher', 'launcher.exe');
  // 资产补齐先于指纹：产物内容已入缓存指纹，hash 时必须已在位（含 cacheHit 路径——产物被清
  // 理后重建，内容变则指纹变，自然走重建而非误命中旧缓存）
  await ensureGuiArtifacts();
  const hash = await computeInputsHash(launcherVersion);
  if (
    (await readStamp(stampPath)) === hash &&
    (await fileExists(setupExe)) &&
    (await fileExists(launcherExe))
  ) {
    return { setupExe, launcherExe, cacheHit: true };
  }

  const esbuild = await import('esbuild');
  const workDir = await mkdtemp(join(tmpdir(), 'dsh-enterprise-sea-'));
  try {
    const pem = await readFile(
      join(repoRoot, 'packages/client-shell/src/assets/public.pem'),
      'utf8',
    );
    await esbuild.build({
      entryPoints: { installer: ENTRIES.installer, launcher: ENTRIES.launcher },
      outdir: join(workDir, 'bundle'),
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: `node${process.versions.node.split('.')[0]}`,
      sourcemap: false,
      legalComments: 'none',
      logLevel: 'silent',
      plugins: [inlinePemPlugin(pem), inlineLauncherVersionPlugin(launcherVersion)],
    });
    await sealSeaExe(
      join(workDir, 'bundle', 'installer.js'),
      'setup-enterprise.exe',
      workDir,
      setupExe,
    );
    // launcher 翻转 GUI 子系统（去控制台窗口，见 flipPeSubsystemToGui）；installer 不翻
    await sealSeaExe(
      join(workDir, 'bundle', 'launcher.js'),
      'launcher.exe',
      workDir,
      launcherExe,
      true,
    );
    await mkdir(buildDir, { recursive: true });
    await writeFile(stampPath, `${JSON.stringify({ inputsHash: hash }, null, 2)}\n`, 'utf8');
    return { setupExe, launcherExe, cacheHit: false };
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * 编排补齐/重建 GUI 资产源产物。判据 = 产物缺失**或源指纹变化**（见 assetNeedsRebuild）：
 * 只看在位与否不够——源码（C#/TSX/构建脚本/vendor 输入）更新后旧产物不会自发重建，stale
 * 产物会被原样封包（实证：LauncherHost.cs 改完 ClientSize 后，旧的 21:24 host.exe 仍被嵌入
 * 安装包）。指纹一致且产物在位才跳过：源未变不重编（csc 产物含 PE 时间戳，无谓重编即无谓
 * 缓存失效）。指纹在构建步成功后写入（先写后败会让下次误跳过重建）；产物在位但指纹文件缺失
 * （本修复上线前的旧产物）→ 视为变化，重编一次后进入稳态。
 * 源清单：web 面 = web/build.mjs + web/src/**；host 面 = host/build.ps1 + host/src/** +
 * host/vendor/**（根下三 DLL 为 vendor 拷出件，随 vendor 输入变化）。指纹文件位于资产面目录
 * 内（web/dist/ 整目录与 host 构建产物均被 .gitignore 排除），且已入 computeInputsHash——
 * 重编后指纹与产物同变，缓存自然失效，二者不会脱节。
 * 非 Windows 没有 csc.exe，宿主源变时直接失败，不调用 powershell。
 */
type GuiSourceState = {
  webHash: string;
  hostHash: string;
  webFingerprintPath: string;
  hostFingerprintPath: string;
  clientShellDir: string;
};

/** 启动器前端与 WebView2 宿主的源指纹（绝对路径参与哈希，只在同一台机器上比较） */
async function guiSourceState(): Promise<GuiSourceState> {
  const clientShellDir = join(repoRoot, 'packages/client-shell');
  const webDir = join(clientShellDir, 'web');
  const hostDir = join(clientShellDir, 'host');
  return {
    clientShellDir,
    webHash: await hashAssetSources(await collectAssetSources(webDir, ['src'], ['build.mjs'])),
    hostHash: await hashAssetSources(
      await collectAssetSources(hostDir, ['src', 'vendor'], ['build.ps1']),
    ),
    webFingerprintPath: join(webDir, 'dist', '.src-fingerprint'),
    hostFingerprintPath: join(hostDir, '.src-fingerprint'),
  };
}

/**
 * 把当前源指纹写入资产目录，使随后的封装跳过重编。
 * 调用方须已备好 web/dist 与 host.exe；指纹用本机绝对路径，不能从别的机器拷来。
 */
export async function recordGuiSourceFingerprints(): Promise<void> {
  const state = await guiSourceState();
  await mkdir(dirname(state.webFingerprintPath), { recursive: true });
  await writeFile(state.webFingerprintPath, `${state.webHash}\n`, 'utf8');
  await writeFile(state.hostFingerprintPath, `${state.hostHash}\n`, 'utf8');
}

/**
 * 非 Windows 没有 csc.exe，宿主只能使用事先编好的 host.exe。
 * @param platform 当前进程平台
 */
export function assertCanRebuildHost(platform: NodeJS.Platform): void {
  if (platform === 'win32') return;
  throw new Error(
    '当前系统无法编译 WebView2 宿主。在 Windows 上执行 packages/client-shell/host/build.ps1，把生成的 host.exe 与 .src-stamp 放入构建目录后重新构建镜像。',
  );
}

/** Linux 容器内预置的 Windows node.exe 路径（与 deploy/Dockerfile 一致） */
export const DEFAULT_SEA_NODE_EXE = '/opt/dsh-enterprise/win-node/node.exe';

export type ResolveSeaHostBinaryOptions = {
  seaNodeExePath?: string;
  currentExecutable?: string;
  /** 测试注入：覆盖 seaNodeExePath 是否存在 */
  seaNodeExeExists?: boolean;
};

/**
 * SEA 注入用的可执行文件。镜像内固定路径存在则用该 PE 外壳，否则用当前 node。
 * @param options 可选覆盖（单测）
 * @returns 注入外壳路径
 */
export function resolveSeaHostBinary(options?: ResolveSeaHostBinaryOptions): string {
  const currentExecutable = options?.currentExecutable ?? process.execPath;
  const seaPath = options?.seaNodeExePath ?? DEFAULT_SEA_NODE_EXE;
  const exists = options?.seaNodeExeExists ?? existsSync(seaPath);
  return exists ? seaPath : currentExecutable;
}

/**
 * 使用 Windows node 外壳注入时，外壳必须是 PE（MZ）。Linux 的 node 二进制注入后员工机无法运行。
 * @param exe 外壳文件头
 * @param path 路径，写入错误信息
 */
export function assertWindowsSeaHost(exe: Buffer, path: string): void {
  if (exe.length < 2 || exe.readUInt16LE(0) !== 0x5a4d) {
    throw new Error(`Windows node 注入外壳不是 PE（缺少 MZ 头）：${path}`);
  }
}

async function ensureGuiArtifacts(): Promise<void> {
  const state = await guiSourceState();
  if (
    assetNeedsRebuild(
      await fileExists(GUI_SEA_ASSETS['launcher-gui/index.html']),
      await readSourceFingerprint(state.webFingerprintPath),
      state.webHash,
    )
  ) {
    await runBuildStep(process.execPath, ['web/build.mjs'], state.clientShellDir, '启动器前端');
    await writeFile(state.webFingerprintPath, `${state.webHash}\n`, 'utf8');
  }
  const hostProducts = [
    GUI_SEA_ASSETS['launcher-gui/host.exe'],
    GUI_SEA_ASSETS['launcher-gui/Microsoft.Web.WebView2.Core.dll'],
    GUI_SEA_ASSETS['launcher-gui/Microsoft.Web.WebView2.WinForms.dll'],
    GUI_SEA_ASSETS['launcher-gui/WebView2Loader.dll'],
  ];
  const hostAllPresent = (await Promise.all(hostProducts.map((p) => fileExists(p)))).every(
    (exists) => exists,
  );
  if (
    assetNeedsRebuild(
      hostAllPresent,
      await readSourceFingerprint(state.hostFingerprintPath),
      state.hostHash,
    )
  ) {
    assertCanRebuildHost(process.platform);
    await runBuildStep(
      'powershell',
      ['-File', 'host/build.ps1'],
      state.clientShellDir,
      'WebView2 宿主',
    );
    await writeFile(state.hostFingerprintPath, `${state.hostHash}\n`, 'utf8');
  }
}

/**
 * 资产重编判据（纯函数供单测锁定语义）：产物缺失必重编；产物在位时，记录指纹与当前源指纹
 * 一致才跳过（null = 无指纹记录——fresh clone 由产物缺失分支覆盖，旧产物无指纹亦视为过期）
 * @param productExists 产物是否在位
 * @param recordedFingerprint 上次构建成功时记录的源指纹（读自产物旁 .src-fingerprint）
 * @param currentFingerprint 本次源清单内容指纹
 * @returns true = 需要重建
 */
export function assetNeedsRebuild(
  productExists: boolean,
  recordedFingerprint: string | null,
  currentFingerprint: string,
): boolean {
  if (!productExists) return true;
  return recordedFingerprint !== currentFingerprint;
}

/**
 * 源清单内容指纹：绝对路径排序后逐文件 update(路径 + 内容)——顺序无关、内容敏感。排序副本
 * 不改入参
 * @param files 源文件绝对路径清单
 * @returns sha256 hex
 */
export async function hashAssetSources(files: string[]): Promise<string> {
  const hash = createHash('sha256');
  for (const file of [...files].sort()) {
    hash.update(file);
    hash.update(await readFile(file));
  }
  return hash.digest('hex');
}

/**
 * 展开资产源清单：base 下若干子树（walk 递归，排序稳定）+ 显式散文件（构建脚本），全绝对路径
 * @param base 资产面根（web/ 或 host/）
 * @param subtrees 递归纳入的子目录（相对 base）
 * @param looseFiles 散文件（相对 base，如 build.mjs / build.ps1）
 */
async function collectAssetSources(
  base: string,
  subtrees: string[],
  looseFiles: string[],
): Promise<string[]> {
  const files = looseFiles.map((rel) => join(base, rel));
  for (const subtree of subtrees) {
    const root = join(base, subtree);
    for (const rel of await walk(root)) files.push(join(root, rel));
  }
  return files;
}

async function readSourceFingerprint(path: string): Promise<string | null> {
  try {
    const content = (await readFile(path, 'utf8')).trim();
    return content || null;
  } catch {
    return null;
  }
}

/**
 * 子进程构建步（编排补齐专用）：stdio pipe 捕获输出，失败时并入异常（csc/esbuild 报错可见
 * ——构建链在服务端进程内运行，静默失败即黑盒）；成功静默不倾倒构建噪音
 * @param command 命令
 * @param args 参数
 * @param cwd 工作目录（packages/client-shell——脚本按仓库相对路径定位）
 * @param label 失败文案中的步骤名
 */
function runBuildStep(command: string, args: string[], cwd: string, label: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout!.setEncoding('utf8');
    child.stdout!.on('data', (chunk: string) => (output += chunk));
    child.stderr!.setEncoding('utf8');
    child.stderr!.on('data', (chunk: string) => (output += chunk));
    child.on('error', reject);
    child.on('exit', (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`${label}编排构建失败（退出码 ${code}）\n${output.trim()}`)),
    );
  });
}

/**
 * 构建期源码替换：config.ts 的信任锚公钥读取（new URL(..., import.meta.url) 形态）→ PEM 字面量。
 * 仅命中 client-shell/src/config.ts 本体；替换目标缺失 = 源码形态已变 → 构建期显式报错（fail-fast）。
 * @param pem 内嵌的 PEM 文本
 * @returns esbuild 插件
 */
function inlinePemPlugin(pem: string): Plugin {
  const targetPath = join(repoRoot, 'packages/client-shell/src/config.ts');
  const readExpr =
    /readFileSync\(\s*fileURLToPath\(new URL\('\.\/assets\/public\.pem', import\.meta\.url\)\),\s*'utf8',?\s*\)/;
  return {
    name: 'dsh-inline-sea-pem',
    setup: (build) => {
      build.onLoad({ filter: /[\\/]config\.ts$/ }, async (args) => {
        if (args.path !== targetPath) return undefined;
        const source = await readFile(args.path, 'utf8');
        const patched = source.replace(readExpr, JSON.stringify(pem));
        if (patched === source) {
          throw new Error(
            'SEA 构建插件未命中 public.pem 读取表达式：client-shell/src/config.ts 资产读取形态已变更，' +
              '须同步更新 packages/server/src/desktop-packages/build.ts 的 inlinePemPlugin。',
          );
        }
        return { contents: patched, loader: 'ts' };
      });
    },
  };
}

/**
 * 构建期源码替换（启动器自烙版本）：launcher/version.ts 的哨兵字面量 → 实际版本
 * JSON 字面量。首处替换语义：仅替换 LAUNCHER_VERSION 赋值处（文件内首处出现），赋值必先于
 * 比较行（const 使用序），isLauncherSealed 比较处的哨兵字面量必须保留——sealed 构建下比较
 * 结果翻转为 true（dev 哨兵形态为 false）。仅命中 client-shell/src/launcher/version.ts 本体；
 * 替换目标缺失 = 源码形态已变 → 构建期显式报错（fail-fast）。
 * 导出供单测锁定 onLoad 接线（命中本体替换 / 他路径放行）——SEA 全链仍走真机自检。
 * @param launcherVersion 自烙版本
 * @returns esbuild 插件
 */
export function inlineLauncherVersionPlugin(launcherVersion: string): Plugin {
  const targetPath = join(repoRoot, 'packages/client-shell/src/launcher/version.ts');
  return {
    name: 'dsh-inline-launcher-version',
    setup: (build) => {
      build.onLoad({ filter: /[\\/]version\.ts$/ }, async (args) => {
        if (args.path !== targetPath) return undefined;
        const source = await readFile(args.path, 'utf8');
        const patched = applyLauncherVersionSentinel(source, launcherVersion);
        if (!patched) {
          throw new Error(
            'SEA 构建插件未命中启动器版本哨兵字面量：client-shell/src/launcher/version.ts 形态已变更，' +
              '须同步更新 packages/server/src/desktop-packages/build.ts 的 inlineLauncherVersionPlugin。',
          );
        }
        return { contents: patched, loader: 'ts' };
      });
    },
  };
}

/**
 * 哨兵字面量（含单引号）→ 版本 JSON 字面量（首处替换 = 赋值行；替换未命中返回 null = fail-fast 判据）。
 * 导出供单测锁定替换语义（赋值替换 / 比较保留 / 未命中）——SEA 全链仍走真机自检。
 * @param source version.ts 源码
 * @param launcherVersion 自烙版本
 * @returns 替换后源码；未命中返回 null
 */
export function applyLauncherVersionSentinel(
  source: string,
  launcherVersion: string,
): string | null {
  const patched = source.replace(`'__LAUNCHER_VERSION__'`, () => JSON.stringify(launcherVersion));
  return patched === source ? null : patched;
}

// PE 头偏移常量（flipPeSubsystemToGui 用）：DOS 头 e_lfanew 固定在 0x3C；Subsystem 字段位于
// PE 签名（4B）+ COFF 头（20B）之后的 Optional 头内偏移 68（PE32/PE32+ 同位）。
const PE_E_LFANEW_OFFSET = 0x3c;
const PE_SUBSYSTEM_FROM_LFANEW = 4 + 20 + 68;
const PE_SUBSYSTEM_CONSOLE = 3; // IMAGE_SUBSYSTEM_WINDOWS_CUI（node.exe 的子系统）
const PE_SUBSYSTEM_GUI = 2; // IMAGE_SUBSYSTEM_WINDOWS_GUI

/**
 * PE Subsystem 字段 3（控制台）→ 2（GUI）：launcher.exe 由 node.exe 字节复制而来，控制台
 * 子系统使 Explorer 双击启动必配一个随进程终身的控制台窗口（登录全程挂黑窗，产品化不可
 * 接受）。翻转为 GUI 子系统后：双击无控制台窗口；Node 照常运行（无控制台时 stdout 写入
 * 静默丢弃，启动器仅错误兜底用 console，可接受）；子进程均自带独立 stdio 不受影响。
 * 纯函数（Buffer→Buffer）供单测锁定偏移/语义。
 * @param exe exe 完整字节（postject 注入后的镜像）
 * @returns 翻转后的字节（长度不变，不改入参）；已为 GUI 子系统返回 null（幂等，无需改写）
 * @throws 非 PE 镜像（MZ/PE 签名缺失、字段越界）或未知子系统——构建链 fail-fast，静默跳过
 *   即产物形态漂移黑盒
 */
export function flipPeSubsystemToGui(exe: Buffer): Buffer | null {
  const subsystemOffset = (lfanew: number) => lfanew + PE_SUBSYSTEM_FROM_LFANEW;
  if (exe.length < PE_E_LFANEW_OFFSET + 4 || exe.readUInt16LE(0) !== 0x5a4d) {
    throw new Error('PE 子系统翻转失败：非 MZ 镜像');
  }
  const lfanew = exe.readInt32LE(PE_E_LFANEW_OFFSET);
  if (lfanew <= 0 || subsystemOffset(lfanew) + 2 > exe.length) {
    throw new Error('PE 子系统翻转失败：e_lfanew 越界');
  }
  if (exe.readUInt32LE(lfanew) !== 0x00004550) {
    throw new Error('PE 子系统翻转失败：无 PE 签名');
  }
  const subsystem = exe.readUInt16LE(subsystemOffset(lfanew));
  if (subsystem === PE_SUBSYSTEM_GUI) return null;
  if (subsystem !== PE_SUBSYSTEM_CONSOLE) {
    throw new Error(`PE 子系统翻转失败：未知子系统 ${subsystem}`);
  }
  const patched = Buffer.from(exe); // 复制改写，入参不可变
  patched.writeUInt16LE(PE_SUBSYSTEM_GUI, subsystemOffset(lfanew));
  return patched;
}

/**
 * sea-config.json 生成（含 GUI 资产 assets 注入，见 GUI_SEA_ASSETS——绝对路径内嵌，源缺失时
 * node --experimental-sea-config 直接报错 fail-fast）→ node --experimental-sea-config 产 blob →
 * 复制本机 node.exe → postject 注入 →（guiSubsystem 目标）翻转 PE 子系统为 GUI
 * @param bundleCjs 入口 CJS 文件
 * @param exeName 产物名
 * @param workDir 构建工作目录（临时）
 * @param finalPath 最终落盘路径
 * @param guiSubsystem 翻转为 GUI 子系统（launcher 去控制台窗口；installer 保持控制台）
 */
async function sealSeaExe(
  bundleCjs: string,
  exeName: string,
  workDir: string,
  finalPath: string,
  guiSubsystem = false,
): Promise<void> {
  const seaConfig = join(workDir, `sea-config-${exeName}.json`);
  const blobPath = join(workDir, `sea-${exeName}.blob`);
  await writeFile(
    seaConfig,
    `${JSON.stringify(
      {
        main: bundleCjs,
        output: blobPath,
        disableExperimentalSEAWarning: true,
        assets: GUI_SEA_ASSETS,
      },
      null,
      2,
    )}\n`,
  );
  await new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, ['--experimental-sea-config', seaConfig], {
      stdio: 'ignore',
    });
    child.on('error', reject);
    child.on('exit', (code) =>
      code === 0
        ? resolve()
        : reject(
            new Error(`node --experimental-sea-config 失败（退出码 ${code}，目标 ${exeName}）`),
          ),
    );
  });
  const { inject } = await import('postject');
  const seaHost = resolveSeaHostBinary();
  const exeCopy = join(workDir, `node-copy-${exeName}`);
  await copyFile(seaHost, exeCopy);
  if (seaHost !== process.execPath) assertWindowsSeaHost(await readFile(exeCopy), seaHost);
  // postject 注入签名的 node.exe 副本仅告警「signature corrupted」，exe 可正常运行（对齐基线已接受 SmartScreen 摩擦）
  await inject(exeCopy, SEA_RESOURCE, await readFile(blobPath), {
    sentinelFuse: SEA_FUSE,
    overwrite: true,
  });
  // 注入后翻转子系统（注入只追加资源不改 Optional 头，Subsystem 字段偏移稳定；签名本已被
  // 注入破坏，头部改写无追加影响）。幂等：已为 GUI 返回 null 不改写。
  if (guiSubsystem) {
    const patched = flipPeSubsystemToGui(await readFile(exeCopy));
    if (patched) await writeFile(exeCopy, patched);
  }
  await mkdir(dirname(finalPath), { recursive: true });
  await rm(finalPath, { force: true }); // Windows 复制不覆盖：清旧产物残留
  await copyFile(exeCopy, finalPath);
}

/**
 * 缓存指纹：client-shell/src + shared/src + host/ + web/ 全量文件（相对路径+内容）+ 两
 * package.json + esbuild 版本 + 本机 node 版本 + build.ts 自身 + 启动器自烙版本（不同 revision
 * 必须缓存失效，否则新 revision 误用旧 exe）。shared 参与 bundle（launcher flow → sync → shared），
 * 须一并纳入；host/ 与 web/ 即 GUI 资产面——源（.cs/.ps1/vendor DLL/src/build.mjs）与产物
 * （host.exe/根三 DLL/dist/index.html）全目录扫描，宿主或前端任何变更（含产物重编）即指纹变 →
 * 重建；产物缺失时 walk 天然跳过（doBuild 已先行编排补齐，hash 时产物在位）。build.ts 自身
 * 参与 = 构建逻辑（插件/打包参数）变更时缓存自动失效。
 * 导出供单测锁定「版本入指纹」与「GUI 资产面入指纹」语义。
 * @param launcherVersion 自烙版本
 * @returns hex 摘要
 */
export async function computeInputsHash(launcherVersion: string): Promise<string> {
  const hash = createHash('sha256');
  const roots = [
    join(repoRoot, 'packages/client-shell/src'),
    join(repoRoot, 'packages/shared/src'),
    join(repoRoot, 'packages/client-shell/host'),
    join(repoRoot, 'packages/client-shell/web'),
  ];
  for (const root of roots) {
    for (const rel of await walk(root)) {
      hash.update(rel);
      hash.update(await readFile(join(root, rel)));
    }
  }
  hash.update(await readFile(join(repoRoot, 'packages/client-shell/package.json')));
  hash.update(await readFile(join(repoRoot, 'packages/shared/package.json')));
  hash.update(await readFile(fileURLToPath(import.meta.url))); // build.ts 自身（构建逻辑变更 → 缓存失效）
  const esbuild = await import('esbuild');
  hash.update(`esbuild=${esbuild.version}`);
  hash.update(`node=${process.versions.node}`);
  hash.update(`launcherVersion=${launcherVersion}`); // 自烙版本（不同 revision 缓存失效）
  return hash.digest('hex');
}

async function walk(root: string, prefix = ''): Promise<string[]> {
  const out: string[] = [];
  for (const ent of (await readdir(root, { withFileTypes: true })).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
    if (ent.isDirectory()) out.push(...(await walk(join(root, ent.name), rel)));
    else if (ent.isFile()) out.push(rel);
  }
  return out;
}

async function readStamp(stampPath: string): Promise<string | null> {
  try {
    const data = JSON.parse(await readFile(stampPath, 'utf8')) as { inputsHash?: unknown };
    return typeof data.inputsHash === 'string' ? data.inputsHash : null;
  } catch {
    return null;
  }
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}
