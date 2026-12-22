/**
 * @file 插件安装域
 * @desc plugin_install 插件分支事务体：tar 契约核验（主包名/版本与目录条目一致——
 *   防错位）→ CLI 形态转换（cli-tar.js：package/ 前缀 + bundleDependencies 注入，
 *   buildCliTarBuffer 仍输出未压缩 ustar）→ 稳定路径暂存
 *   （$DSH_HOME/.market-cache/<entryId>.tar：写入 gzip(ustar)，mtime 0，供
 *   dsh plugin add / pnpm 12 按 npm pack 解压；路径后缀仍为 .tar，同条目恒同路径覆盖写）
 *   → 官方 CLI 通道执行（dsh-cli.js）→ 读回核验（主包版本 +
 *   家族成员 bundled 布局存在性——CLI 成功输出不采信，以本机读回为判据）→ 结果态。
 *   插件无确认闸门：node_modules 为包管理状态而非用户内容（技能覆盖确认 = 数据丢失
 *   防护的对照理由）。暂存 tar 成功与失败均保留（重装物料 + profile 状态一致性）。
 *   模块纯 Node（node 内建 + 同包域模块），零 cordis 依赖、零凭据读取。
 * @author felix-he
 */
/* global Buffer */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { readLocalPluginVersion } from './catalog.js';
import { applyPluginInstallStateFlags, localAheadInstallRejectMessage } from './plugin-version.js';
import { comparePluginVersions } from './semver.js';
import { parseTarEntries } from './tar-extract.js';
import { buildCliTarBuffer } from './cli-tar.js';
import { resolveDshCliPath, runDshPluginAdd } from './dsh-cli.js';
import {
  pluginLoadEffectNote,
  pluginReinstalledTail,
  pluginRestartCallout,
} from './plugin-load-effect.js';
import { coerceInstallProfile, pluginNodeModulesRoot } from './profile.js';

// 暂存目录（home 根点状目录：sync profiles 替换面外，天然存活）
const MARKET_CACHE_DIR = '.market-cache';

// 目录行 id 的文件名守卫：id 来自服务端（UUID），边界处仍不信任可解释为路径的形态
function assertSafeEntryId(entryId) {
  if (typeof entryId !== 'string' || entryId === '') return false;
  return /^[A-Za-z0-9._-]+$/.test(entryId) && !entryId.includes('..');
}

// 家族成员落位核验（实证 bundled 布局）：node_modules/<主包>/node_modules/<关联包>/package.json
function siblingPackageFile(dshHome, mainName, siblingName, profile) {
  const segments = siblingName.split('/');
  if (segments.some((s) => s === '' || s === '.' || s === '..')) return null;
  const nmRoot = pluginNodeModulesRoot(dshHome, profile);
  if (nmRoot === null) return null;
  return join(nmRoot, ...mainName.split('/'), 'node_modules', ...segments, 'package.json');
}

/**
 * 本机插件安装判定（fresh / 已装携带 priorVersion）——仅影响结果态报告，无短路分支
 * @param dshHome 企业 home
 * @param name 插件包名（与目录条目一致）
 * @param latestVersion 目录最新已发布版本
 * @returns { kind: 'fresh' } | { kind: 'market', priorVersion }
 */
export function planPluginInstall(dshHome, name, latestVersion, profile) {
  const installed = readLocalPluginVersion(dshHome, name, profile);
  if (installed === null) return { kind: 'fresh' };
  const plan = { kind: 'market', priorVersion: installed };
  applyPluginInstallStateFlags(plan, installed, latestVersion);
  return plan;
}

/**
 * 插件安装事务体：核验 → 转换暂存 → 官方 CLI 通道 → 读回核验 → 结果态。
 * 执行序内任何失败都不抛出，返回 { ok: false, message }（中文引导）；成功返回
 * { ok: true, value }（插件结果形态）。CLI 注入面：options.execAdd（执行器替换，
 * 签名对齐 runDshPluginAdd——单测与 verify 的契约形状锚点）、options.cliPath
 * （显式 CLI 路径，覆盖定位锚）、options.timeoutMs。
 * 可选 onStage（CLI 相位进度消费）：官方通道启动时回调 { phase: 'install' } 一次，
 * 执行期输出块经 onOutput 接线按完整行回调 { phase: 'install', line }（跨块缓冲
 * 半行、清理行尾 CR、空行不回调）；缺省（含非函数）零回调零行为变化，事务体与
 * 错误文案零变化。
 * @param dshHome 企业 home
 * @param entry 条目事实 { name, entryId, version, sha256 }（来自服务端目录行）
 * @param tarBuffer 市场插件 tar 字节（下载产物）
 * @param options { cliPath?, execAdd?, timeoutMs?, onStage? }
 */
export async function applyPluginInstall(dshHome, entry, tarBuffer, options = {}) {
  const installProfile = coerceInstallProfile(options.profile);
  if (installProfile === null) {
    return { ok: false, message: '插件 profile 非法（仅接受 desktop 或 web），已中止安装' };
  }
  const { name, entryId, version, sha256 } = entry;
  if (typeof name !== 'string' || name === '') {
    return { ok: false, message: '插件包名缺失或非法，无法安装' };
  }
  if (!assertSafeEntryId(entryId)) {
    return {
      ok: false,
      message: '目录条目 id 形态异常（服务端版本不匹配），请联系管理员核对服务端版本',
    };
  }
  if (!Buffer.isBuffer(tarBuffer) || tarBuffer.length === 0) {
    return { ok: false, message: '安装包为空或不是二进制缓冲区，无法安装' };
  }

  // 本机判定（安装前读回——priorVersion 报告依据；无确认闸门）
  const plan = planPluginInstall(dshHome, name, version, installProfile);
  if (plan.kind === 'market') {
    const cmp = comparePluginVersions(plan.priorVersion, version);
    if (cmp !== null && cmp > 0) {
      return {
        ok: false,
        message: localAheadInstallRejectMessage(plan.priorVersion, version),
      };
    }
  }

  const computed = createHash('sha256').update(tarBuffer).digest('hex');
  if (computed !== sha256) {
    return {
      ok: false,
      message: '安装包指纹与服务端登记不一致，已中止安装；请重试，仍失败请联系管理员',
    };
  }
  let entries;
  try {
    entries = parseTarEntries(tarBuffer);
  } catch (err) {
    return {
      ok: false,
      message: `安装包归档解析失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }

  // tar 契约核验（破坏性步骤前——零落盘零 CLI 调用）
  const rootPkgEntry = entries.find((e) => e.type === 'file' && e.path === 'package.json');
  if (!rootPkgEntry) {
    return { ok: false, message: '安装包缺根直属 package.json，已中止安装' };
  }
  let rootPkg;
  try {
    rootPkg = JSON.parse(rootPkgEntry.data.toString('utf8'));
  } catch {
    return { ok: false, message: '安装包主包 package.json 不是合法 JSON，已中止安装' };
  }
  if (rootPkg?.name !== name) {
    return {
      ok: false,
      message: `安装包主包名与目录条目不符（包内 ${String(rootPkg?.name)} ≠ 条目 ${name}），已中止安装`,
    };
  }
  if (rootPkg?.version !== version) {
    return {
      ok: false,
      message: `安装包主包版本与目录版本不符（包内 ${String(rootPkg?.version)} ≠ 目录 ${version}），已中止安装`,
    };
  }

  // CLI 形态转换 + 稳定路径暂存（覆盖写；同条目安装/升级/重装恒同路径）
  let converted;
  try {
    converted = buildCliTarBuffer(entries);
  } catch (err) {
    return {
      ok: false,
      message: `安装包形态转换失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
  const cacheDir = join(dshHome, MARKET_CACHE_DIR);
  const tarPath = join(cacheDir, `${entryId}.tar`);
  try {
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(tarPath, gzipSync(converted.tarBuffer, { mtime: 0 }));
  } catch (err) {
    return {
      ok: false,
      message: `安装包暂存失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }

  // 官方 CLI 通道（唯一通道；注入缝缺省 = 定位锚 + 真实执行器）
  const cliPath =
    typeof options.cliPath === 'string' && options.cliPath !== ''
      ? options.cliPath
      : resolveDshCliPath();
  if (!cliPath && !options.execAdd) {
    return {
      ok: false,
      message: `当前 ${installProfile} profile 的官方 dsh 命令行未定位到，已中止插件安装`,
    };
  }
  const execAdd = options.execAdd ?? runDshPluginAdd;
  // CLI 相位进度接线：启动事件一次 + 输出块按完整行转发（onStage 缺省时零接线零回调）。
  // 输出块到行的解析在此收敛（执行器只透传块文本）；跨块半行缓冲至行终止，行尾 CR 清理、
  // 空行不回调。真执行器（runDshPluginAdd）与注入假执行器共用同一 onOutput 契约。
  const onStage = typeof options.onStage === 'function' ? options.onStage : null;
  let halfLine = '';
  const onOutput = onStage
    ? (text) => {
        halfLine += text;
        const lines = halfLine.split('\n');
        halfLine = lines.pop() ?? '';
        for (const raw of lines) {
          const line = raw.trim();
          if (line !== '') onStage({ phase: 'install', line });
        }
      }
    : undefined;
  if (onStage) onStage({ phase: 'install' });
  const res = await execAdd({
    cliPath,
    tarPath,
    dshHome,
    profile: installProfile,
    timeoutMs: options.timeoutMs,
    onOutput,
  });
  if (!res.ok) return { ok: false, message: res.message };

  // 读回核验：CLI 成功输出不采信，以本机落位为判据
  const installedVersion = readLocalPluginVersion(dshHome, name, installProfile);
  if (installedVersion !== version) {
    return {
      ok: false,
      message: `官方通道执行完成，但本机落位版本与目录不符（实际 ${installedVersion ?? '未落位'} ≠ 目录 ${version}）；请重试，仍失败请联系管理员`,
    };
  }
  const missing = [];
  for (const sib of converted.siblingNames) {
    const pkgFile = siblingPackageFile(dshHome, name, sib, installProfile);
    let present = false;
    try {
      JSON.parse(readFileSync(pkgFile, 'utf8'));
      present = true;
    } catch {
      // 缺失或不可读即未落位（读回核验语义，不区分原因）
    }
    if (!present) missing.push(sib);
  }
  if (missing.length > 0) {
    return {
      ok: false,
      message: `家族关联包未落位：${missing.join('、')}；安装结果不完整，请重试或联系管理员`,
    };
  }

  const value = { type: 'plugin', name, version, sha256, sizeBytes: tarBuffer.length };
  if (plan.kind === 'market') {
    value.previousVersion = plan.priorVersion;
    if (plan.priorVersion === version) {
      value.result = 'reinstalled';
      value.idempotent = true;
    } else {
      const cmp = comparePluginVersions(plan.priorVersion, version);
      value.result = cmp !== null && cmp < 0 ? 'upgraded' : 'reinstalled';
    }
  } else {
    value.result = 'installed';
  }
  if (converted.siblingNames.length > 0) value.siblingPackages = converted.siblingNames;
  value.profile = installProfile;
  value.loadEffectNote = pluginLoadEffectNote(installProfile);
  value.restartCallout = pluginRestartCallout(installProfile);
  value.reinstalledTail = pluginReinstalledTail(installProfile);
  return { ok: true, value };
}
