/**
 * @file 官方 CLI 通道执行器
 * @desc 插件安装事务的外部进程半：定位本机官方 dsh 命令行并代为执行插件安装命令
 *   （dsh plugin --profile desktop add <tar>——plugin 子命令不可省：裸 --profile desktop
 *   走 boot 类命令面，对 desktop profile 一律硬拒「managed exclusively by the Electron
 *   application」）。
 *   通道纪律 = 官方 CLI 唯一（dsh plugin --profile desktop add <tar>，内部转发内置 pnpm
 *   实体事务、继承桌面 GUI 安装源配置）；禁止任何裸 pnpm/npm 回退——外部 pnpm 产生绝对
 *   路径 junction，破坏发行物自包含契约。CLI 相对布局（真机实证）：安装根 exe 同级
 *   resources/runtime/cli/bin/ 下（win32 为 dsh.cmd，posix 为 dsh），宿主进程自
 *   process.execPath 起有限祖先层探测一层即命中（桌面宿主 = 安装根 Electron exe）。
 *   定位顺序：进程 argv[1] 为 bin.js/dsh/dsh.cmd 时优先；否则 execPath 祖先层命中
 *   resources/runtime/cli/bin。.js 入口命令前加 node，dsh.cmd 仍双引号包裹。执行器为纯
 *   Node（child_process + 内建），零 cordis 依赖、零凭据；execPathOverride /
 *   argvEntryOverride / spawnImpl 注入缝供单测与 verify 消费（分层诚实：
 *   契约形状由注入覆盖，真实通道行为由真机走查覆盖）；可选 onOutput 输出块回调供安装
 *   进度消费（CLI 内建流式转发 pnpm 输出，真机实证）。官方 plugin add 之前：若
 *   profiles/<profile>/node_modules/.modules.yaml 记录 packageManager: pnpm@x.y.z，
 *   先在当前环境（cwd=dshHome、env 含 DSH_HOME）执行 corepack prepare 对齐该版本，
 *   成功后再跑 plugin add；无记录则跳过。web profile 且同文件有 storeDir 行时，仅
 *   本次 plugin spawn 的 env 注入 npm_config_store_dir（不对 desktop 写、不写入 prepare
 *   env、不改命令行）。失败（退出码非 0）时 message 拼接 stdout 与 stderr 尾部（pnpm
 *   错误码常在 stdout）。prepareImpl / spawnImpl 注入缝分工不变。
 * @author felix-he
 */
/* global process, Buffer, setTimeout, clearTimeout */
import { spawn } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, posix, win32 } from 'node:path';
import { coerceInstallProfile } from './profile.js';

// 官方 CLI 在安装树中的相对位置（resources 与安装根 exe 同级）
const CLI_RELATIVE_SEGMENTS = ['resources', 'runtime', 'cli', 'bin'];
// 祖先探测上限：桌面宿主一层命中；其余宿主形态（asar 解包目录等）最深层不超过四层
const MAX_ANCESTOR_DEPTH = 4;

// 输出捕获上限（保尾部）：pnpm 事务输出可长（家族多包进度行），截尾保留诊断有效性
const MAX_CAPTURED_OUTPUT_BYTES = 256 * 1024;

// pnpm 事务含依赖解析与下载（家族可达数十包），默认超时给足余量
export const DEFAULT_ADD_TIMEOUT_MS = 600_000;

// .modules.yaml 行匹配（行首可空白；storeDir 取冒号后至行尾，trim 后空视为缺失）
const MODULES_YAML_PNPM_MANAGER_RE = /^\s*packageManager:\s*pnpm@(\d+\.\d+\.\d+)\s*$/m;
const MODULES_YAML_STORE_DIR_RE = /^\s*storeDir:\s*(.+)\s*$/m;

function isRegularFile(path) {
  let st;
  try {
    st = statSync(path);
  } catch {
    st = undefined;
  }
  return Boolean(st?.isFile());
}

const OFFICIAL_ENTRY_NAMES = new Set(['bin.js', 'dsh', 'dsh.cmd']);

function resolveArgvCliEntry(argvEntryOverride) {
  const entry =
    typeof argvEntryOverride === 'string' && argvEntryOverride !== ''
      ? argvEntryOverride
      : typeof process.argv[1] === 'string'
        ? process.argv[1]
        : '';
  if (entry === '') return null;
  const base = basename(entry);
  if (!OFFICIAL_ENTRY_NAMES.has(base)) return null;
  return isRegularFile(entry) ? entry : null;
}

/**
 * 定位官方 dsh 命令行入口：优先当前进程 argv[1]（云 home 等为 bin.js）；否则从 execPath
 * 沿祖先探测 resources/runtime/cli/bin（win32 dsh.cmd / posix dsh）。
 * @param execPathOverride 宿主可执行路径覆盖（单测；缺省 process.execPath）
 * @param argvEntryOverride 进程入口脚本覆盖（单测；缺省 process.argv[1]）
 * @returns CLI 绝对路径；未命中 null
 */
export function resolveDshCliPath(execPathOverride, argvEntryOverride) {
  const argvHit = resolveArgvCliEntry(argvEntryOverride);
  if (argvHit) return argvHit;

  const execPath =
    typeof execPathOverride === 'string' && execPathOverride !== ''
      ? execPathOverride
      : process.execPath;
  const fileName = process.platform === 'win32' ? 'dsh.cmd' : 'dsh';
  let dir = dirname(execPath);
  for (let depth = 0; depth <= MAX_ANCESTOR_DEPTH; depth++) {
    const candidate = join(dir, ...CLI_RELATIVE_SEGMENTS, fileName);
    if (isRegularFile(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) break; // 文件系统根
    dir = parent;
  }
  return null;
}

function formatCliInvocation(cliPath) {
  const lower = cliPath.toLowerCase();
  if (lower.endsWith('.js') || basename(cliPath) === 'bin.js') {
    return `node "${cliPath}"`;
  }
  return `"${cliPath}"`;
}

// 输出尾部捕获：超过上限时丢弃头部（诊断价值集中在尾部——错误与摘要行）
function appendTail(chunks, total, chunk) {
  let nextTotal = total + chunk.length;
  if (nextTotal > MAX_CAPTURED_OUTPUT_BYTES) {
    let drop = nextTotal - MAX_CAPTURED_OUTPUT_BYTES;
    while (chunks.length > 0 && drop > 0) {
      const head = chunks[0];
      if (head.length <= drop) {
        chunks.shift();
        drop -= head.length;
      } else {
        chunks[0] = head.subarray(drop);
        drop = 0;
      }
    }
    nextTotal = MAX_CAPTURED_OUTPUT_BYTES;
  }
  chunks.push(chunk);
  return nextTotal;
}

function tailText(chunks, limitBytes) {
  const buf = Buffer.concat(chunks);
  const sliced = buf.length > limitBytes ? buf.subarray(buf.length - limitBytes) : buf;
  return sliced.toString('utf8').trim();
}

function readModulesYamlFields(dshHome, profile) {
  const modulesYaml = join(dshHome, 'profiles', profile, 'node_modules', '.modules.yaml');
  let text;
  try {
    text = readFileSync(modulesYaml, 'utf8');
  } catch {
    return { pnpmVersion: null, storeDir: null };
  }
  const pmMatch = text.match(MODULES_YAML_PNPM_MANAGER_RE);
  const storeMatch = text.match(MODULES_YAML_STORE_DIR_RE);
  let storeDir = null;
  if (storeMatch) {
    const trimmed = storeMatch[1].trim();
    if (trimmed !== '') storeDir = trimmed;
  }
  return { pnpmVersion: pmMatch ? pmMatch[1] : null, storeDir };
}

function readProfilePnpmVersion(dshHome, profile) {
  return readModulesYamlFields(dshHome, profile).pnpmVersion;
}

function readProfileStoreDir(dshHome, profile) {
  return readModulesYamlFields(dshHome, profile).storeDir;
}

function pluginSpawnEnv(baseEnv, dshHome, resolvedProfile) {
  if (resolvedProfile !== 'web') return baseEnv;
  const storeDir = readProfileStoreDir(dshHome, resolvedProfile);
  if (storeDir === null) return baseEnv;
  return { ...baseEnv, npm_config_store_dir: storeDir };
}

function formatPluginCommandFailureDetails(stdoutTail, stderrTail) {
  const parts = [];
  if (stdoutTail !== '') parts.push(stdoutTail);
  if (stderrTail !== '') parts.push(stderrTail);
  if (parts.length === 0) return '';
  return `：${parts.join('；')}`;
}

function spawnAndWait(command, options, spawnFn) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawnFn(command, options);
    } catch {
      resolve({ ok: false, message: 'corepack prepare 命令启动失败，已中止插件安装' });
      return;
    }
    if (!child || typeof child.on !== 'function') {
      resolve({
        ok: false,
        message: 'corepack prepare 命令启动失败（无效子进程句柄），已中止插件安装',
      });
      return;
    }
    const stderrChunks = [];
    if (child.stderr) {
      child.stderr.on('data', (chunk) => {
        if (chunk?.length) stderrChunks.push(chunk);
      });
    }
    child.on('error', (err) => {
      resolve({
        ok: false,
        message: `corepack prepare 命令启动失败：${err instanceof Error ? err.message : String(err)}；已中止插件安装`,
      });
    });
    child.on('exit', (code) => {
      if (code === 0) {
        resolve({ ok: true });
        return;
      }
      const stderrTail = tailText(stderrChunks, 1024);
      resolve({
        ok: false,
        message:
          `未能把当前环境的 pnpm 对齐到该 profile 已记录的 pnpm 版本（corepack 退出码 ${code === null ? '未知' : code}` +
          (stderrTail === '' ? '' : `：${stderrTail}`) +
          '），已中止安装',
      });
    });
  });
}

async function runCorepackPrepareIfNeeded(dshHome, profile, env, prepareImpl) {
  const pnpmVersion = readProfilePnpmVersion(dshHome, profile);
  if (pnpmVersion === null) return { ok: true };
  const command = `corepack prepare pnpm@${pnpmVersion} --activate`;
  const options = { cwd: dshHome, env, shell: true, windowsHide: true };
  if (typeof prepareImpl === 'function') {
    return prepareImpl(command, options);
  }
  return spawnAndWait(command, options, spawn);
}

// 超时击杀整进程树：shell 子进程只是树根，官方 CLI 内部还会拉起 node/pnpm 子进程，
// 仅杀根进程会留下孤儿事务。win32 用 taskkill /T /F（按树终止）；posix 尽力 kill。
function killProcessTree(child) {
  const pid = child?.pid;
  if (typeof pid !== 'number' || pid <= 0) return;
  if (process.platform === 'win32') {
    try {
      spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    } catch {
      // 击杀失败不掩盖超时事实（结果仍按超时失败报告）
    }
  } else {
    try {
      child.kill('SIGKILL');
    } catch {
      // 同上
    }
  }
}

/**
 * 执行官方插件安装命令：`"<cliPath>" --profile desktop add "<tarPath>"`（含空格路径以
 * 双引号包裹；参数面固定）。env 显式注入 DSH_HOME（不信任父进程环境）、cwd = dshHome。
 * 可选 onOutput（CLI 相位进度消费）：stdout/stderr 块到达即回调块文本（utf8 解码原样
 * 透传，行语义解析归消费方——CLI 内建流式转发 pnpm 输出，真机实证），缺省（含非函数）
 * 零回调，输出尾部捕获与返回形态逐字不变。
 * @param params 执行参数：cliPath（CLI 绝对路径）、tarPath（暂存 tar 绝对路径）、dshHome
 *   （企业 home）、profile（官方 profile，缺省 desktop，仅 desktop/web）、timeoutMs
 *   （缺省 600 秒）、prepareImpl（corepack prepare 注入缝，签名 (command, options) =>
 *   Promise<{ok: boolean, message?: string}>；缺省真 spawn）、spawnImpl（仅官方 plugin
 *   spawn 注入缝）、onOutput（输出块回调，签名 (text: string) => void）
 * @returns {Promise<{ok: true, stdoutTail: string, stderrTail: string} | {ok: false, message: string}>}
 *   失败不抛出，中文错误（退出码 + stdout/stderr 尾部 / 超时 / 无法启动）
 */
export async function runDshPluginAdd({
  cliPath,
  tarPath,
  dshHome,
  profile,
  timeoutMs,
  prepareImpl,
  spawnImpl,
  onOutput,
}) {
  // 桌面 CLI 在 win32 上是盘符路径；CI 与校验可能在 posix 上跑，两种绝对路径都接受
  if (
    typeof cliPath !== 'string' ||
    cliPath === '' ||
    !(posix.isAbsolute(cliPath) || win32.isAbsolute(cliPath))
  ) {
    return { ok: false, message: '官方 CLI 路径缺失或非绝对路径，无法执行插件安装' };
  }
  if (
    typeof tarPath !== 'string' ||
    tarPath === '' ||
    !(posix.isAbsolute(tarPath) || win32.isAbsolute(tarPath))
  ) {
    return { ok: false, message: '安装包路径缺失或非绝对路径，无法执行插件安装' };
  }
  if (typeof dshHome !== 'string' || dshHome === '') {
    return { ok: false, message: '企业 home 缺失，无法执行插件安装' };
  }
  const resolvedProfile = coerceInstallProfile(profile);
  if (resolvedProfile === null) {
    return { ok: false, message: '插件 profile 非法（仅接受 desktop 或 web），已中止安装' };
  }
  const timeout =
    typeof timeoutMs === 'number' && timeoutMs > 0 ? timeoutMs : DEFAULT_ADD_TIMEOUT_MS;

  const env = { ...process.env, DSH_HOME: dshHome };
  const prep = await runCorepackPrepareIfNeeded(dshHome, resolvedProfile, env, prepareImpl);
  if (!prep.ok) {
    return {
      ok: false,
      message: prep.message ?? '未能把当前环境的 pnpm 对齐到该 profile 已记录的版本，已中止安装',
    };
  }

  const command = `${formatCliInvocation(cliPath)} plugin --profile ${resolvedProfile} add "${tarPath}"`;
  const pluginEnv = pluginSpawnEnv(env, dshHome, resolvedProfile);
  const spawnFn = spawnImpl ?? spawn;
  const notify = typeof onOutput === 'function' ? onOutput : null;
  let child;
  try {
    child = spawnFn(command, { cwd: dshHome, env: pluginEnv, shell: true, windowsHide: true });
  } catch {
    return { ok: false, message: '官方插件安装命令启动失败，请重试' };
  }
  if (!child || typeof child.on !== 'function') {
    return { ok: false, message: '官方插件安装命令启动失败（无效子进程句柄），请重试' };
  }

  return new Promise((resolve) => {
    let settled = false;
    let stdoutTotal = 0;
    let stderrTotal = 0;
    const stdoutChunks = [];
    const stderrChunks = [];
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      killProcessTree(child);
      resolve({
        ok: false,
        message: `官方插件安装超时（超过 ${Math.floor(timeout / 1000)} 秒，依赖解析与下载可能受网络影响），已终止安装命令；请稍后重试`,
      });
    }, timeout);

    const onStdout = (chunk) => {
      if (chunk && chunk.length > 0) {
        stdoutTotal = appendTail(stdoutChunks, stdoutTotal, chunk);
        if (notify) notify(chunk.toString('utf8'));
      }
    };
    const onStderr = (chunk) => {
      if (chunk && chunk.length > 0) {
        stderrTotal = appendTail(stderrChunks, stderrTotal, chunk);
        if (notify) notify(chunk.toString('utf8'));
      }
    };
    if (child.stdout) child.stdout.on('data', onStdout);
    if (child.stderr) child.stderr.on('data', onStderr);

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        ok: false,
        message: `官方插件安装命令启动失败：${err instanceof Error ? err.message : String(err)}`,
      });
    });
    child.on('exit', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) {
        resolve({
          ok: true,
          stdoutTail: tailText(stdoutChunks, 2048),
          stderrTail: tailText(stderrChunks, 2048),
        });
        return;
      }
      const stdoutTail = tailText(stdoutChunks, 2048);
      const stderrTail = tailText(stderrChunks, 2048);
      resolve({
        ok: false,
        message:
          `官方插件安装命令失败（退出码 ${code === null ? '未知' : code}）` +
          formatPluginCommandFailureDetails(stdoutTail, stderrTail) +
          '；请依据上述信息排查（如依赖解析失败、网络不可达），或联系管理员',
      });
    });
  });
}
