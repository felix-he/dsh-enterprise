/**
 * @file 统一安装域（技能事务 + 入口分发）
 * @desc plugin_install 的域入口与技能事务体：installExtension 统一分发（环境检查 →
 *   目录解析 → 按条目类型分发）；技能链 = 同层碰撞/升级/幂等判定（判定先于下载，确认
 *   未通过零网络零改动）→ 匿名下载 → sha256 校验 → 清空重建落位 $DSH_HOME/skills/<名称>
 *   → 写安装标记 → 热生效（DSH watcher 运行时事实，工具只如实报告）；插件链 =
 *   匿名下载 → 插件安装事务（lib/market/plugin-install.js：契约核验 → CLI 形态转换
 *   暂存 → 官方 CLI 通道 → 读回核验）。共享段 resolveExtensionTarget（目录解析：零命中
 *   /歧义/type 消歧）与 downloadExtensionTar（匿名下载 + 体积上限）为技能与插件两链
 *   同一实现（两端口径不漂移）。可选 onProgress 为分相位进度回调（面板安装进度消费）：
 *   下载段流式逐块累计，有合法 content-length 携带字节比例，无则不定式；插件链 CLI
 *   相位经 onStage 转发启动事件与行事件（执行器 onOutput 块文本 → 完整行）——缺省时
 *   两链零回调零变化。技能落位纪律 = 整目录清空重建（与 sync 物化同纪律，
 *   防残留旧文件毒化新版本）；同版本重复安装走完整重装事务（结果幂等收敛，兼作本机
 *   内容损坏后的修复通道）。碰撞检查 = 目标目录已存在且无市场标记（本机自建）时返回
 *   confirmRequired 待用户确认——数据丢失防护，非门禁；有标记即市场物化槽位，升级/
 *   重装直接重建。写相位（清空重建整段）对瞬态 fs 错误（EPERM/EBUSY/ENOTEMPTY）有界
 *   重试——删除被跟踪目录后毫秒级同名重建在本机安全软件下可被瞬态拒绝（真机实证、
 *   秒级自愈），重试耗尽如实报错且事务可整体重放自愈。安装标记契约与浏览域读侧
 *   （MARKER_FILE）同源：JSON 对象 { entryId, version } 恰两字段。模块纯 Node
 *   （node 内建 + env.js + 同包域模块 + 全局 fetch），零 cordis 依赖、零凭据读取
 *   ——安装与浏览同为匿名零凭据面。
 * @author felix-he
 */
/* global process, fetch, Buffer, setTimeout */
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readServerUrl } from './env.js';
import {
  MARKER_FILE,
  fetchCatalogRows,
  readLocalPluginVersion,
  readSkillInstallMarkers,
} from './catalog.js';
import { localAheadInstallRejectMessage } from './plugin-version.js';
import { comparePluginVersions } from './semver.js';
import { SKILL_NAME_RE } from './skill.js';
import { MAX_EXTENSION_BYTES } from '../extension-pack.js';
import { parseTarEntries } from './tar-extract.js';
import { applyPluginInstall } from './plugin-install.js';
import { coerceInstallProfile } from './profile.js';

// 目标占用判定（skills 根枚举而非 existsSync：本机安全软件对 stat 家族在 reparse point 上
// 存在假阴性窗口，目录枚举始终反映 OS 真相——sync 注册守卫同教训）；任何形态的同名条目
// （目录或平铺文件）都构成占用。
function targetOccupied(dshHome, name) {
  try {
    return readdirSync(join(dshHome, 'skills')).includes(name);
  } catch {
    return false; // skills 根不存在 = 目标未占用（全新安装常态）
  }
}

// ── 本机判定（先于下载：碰撞/升级/幂等三分支）────────────────────────────────
// 标记 = 市场安装态唯一判据（浏览域读侧契约）；无标记的同名占用 = 本机自建 → 覆盖须确认。
export function planSkillInstall(dshHome, name, latestVersion) {
  const marker = readSkillInstallMarkers(dshHome).get(name) ?? null;
  if (marker !== null) {
    return {
      kind: 'market',
      priorVersion: marker.version,
      upgradable: marker.version !== latestVersion,
    };
  }
  return targetOccupied(dshHome, name) ? { kind: 'local' } : { kind: 'fresh' };
}

// 覆盖确认返回形态（安装编排与事务体共用的单一文案源）
function confirmRequiredValue(name, version) {
  return {
    confirmRequired: true,
    type: 'skill',
    name,
    version,
    message:
      `目标位置已存在本机自建技能「${name}」（非市场安装）。继续安装将清空重建该目录，` +
      '本机内容将丢失且无法找回。请先向用户确认；确认覆盖后以 confirm=true 重新调用，' +
      '用户不同意则停止安装（本机内容保持原样）。',
  };
}

// ── 安装事务体（校验链全通过才清空重建；标记写入为末步）──────────────────
// 顺序：名称守卫 → 判定复走（自建覆盖未确认即中止）→ sha256 复核 → 归档解析 → 根一致性 →
// SKILL.md 存在性 → 清空重建 → 写内容 → 写标记。任一校验失败发生在破坏性步骤（rm）之前，
// 目标既有内容逐字节原样；标记是事务完成信号（中途失败的半态目录由下次安装自愈）。
// tar 内可能携带陈旧标记（提交者把市场已装技能原样提交所致），末步写正确标记覆盖——
// 读侧终态恒为本次安装事实。
// 写相位瞬态窗口：删除已跟踪目录后毫秒级同名重建可被拒（真机升级链实证：EPERM，
// 秒级自愈；外部进程探针不复现——窗口仅宿主进程内偶发）。有界重试覆盖秒级窗口
//（写相位整段幂等，重复执行收敛），重试耗尽如实报错且事务可整体重放自愈。
export function isTransientWriteError(err) {
  const code = err?.code;
  return code === 'EPERM' || code === 'EBUSY' || code === 'ENOTEMPTY';
}

const WRITE_ATTEMPTS = 3;
const WRITE_BACKOFF_MS = [500, 1500];

export async function applySkillInstall(dshHome, entry, tarBuffer, confirm = false) {
  const { name, entryId, version, sha256 } = entry;
  if (typeof name !== 'string' || !SKILL_NAME_RE.test(name)) {
    return { ok: false, message: `技能名「${name}」不合法（须为 kebab-case），无法安装` };
  }
  const plan = planSkillInstall(dshHome, name, version);
  if (plan.kind === 'local' && confirm !== true) {
    return { ok: true, value: confirmRequiredValue(name, version) };
  }
  if (!Buffer.isBuffer(tarBuffer) || tarBuffer.length === 0) {
    return { ok: false, message: '安装包为空或不是二进制缓冲区，无法安装' };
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
  if (!entries.some((e) => e.type === 'dir' && e.path === name)) {
    return {
      ok: false,
      message: `安装包根直属目录与条目名不符（缺少「${name}」目录条目），已中止安装`,
    };
  }
  for (const e of entries) {
    if (e.path !== name && !e.path.startsWith(`${name}/`)) {
      return {
        ok: false,
        message: `安装包含根外条目「${e.path}」（与条目名不符），已中止安装`,
      };
    }
  }
  if (!entries.some((e) => e.type === 'file' && e.path === `${name}/SKILL.md`)) {
    return {
      ok: false,
      message: '安装包缺根直属 SKILL.md（运行时不会装载该技能），已中止安装',
    };
  }

  const skillsRoot = join(dshHome, 'skills');
  const targetDir = join(skillsRoot, name);
  for (let attempt = 0; ; attempt++) {
    try {
      mkdirSync(skillsRoot, { recursive: true });
      rmSync(targetDir, { recursive: true, force: true });
      for (const e of entries) {
        const dest = join(skillsRoot, e.path);
        if (e.type === 'dir') mkdirSync(dest, { recursive: true });
        else writeFileSync(dest, e.data);
      }
      writeFileSync(join(targetDir, MARKER_FILE), JSON.stringify({ entryId, version }));
      break;
    } catch (err) {
      if (attempt >= WRITE_ATTEMPTS - 1 || !isTransientWriteError(err)) {
        return {
          ok: false,
          message: `安装落盘失败：${err instanceof Error ? err.message : String(err)}`,
        };
      }
      await new Promise((resolve) => setTimeout(resolve, WRITE_BACKOFF_MS[attempt] ?? 1500));
    }
  }

  const value = { type: 'skill', name, version, sha256, sizeBytes: tarBuffer.length };
  if (plan.kind === 'market') {
    value.previousVersion = plan.priorVersion;
    if (plan.priorVersion === version) {
      value.result = 'reinstalled';
      value.idempotent = true;
    } else {
      value.result = 'upgraded';
    }
  } else {
    value.result = 'installed';
    if (plan.kind === 'local') value.overwrittenLocal = true;
  }
  return { ok: true, value };
}

// ── 共享段：目录解析（技能与插件两链同一实现，口径不漂移）────────────────────
// 名称 + 可选 type 消歧（技能与插件同名时须显式指明）；命中行做条目事实字段校验
// （id/最新版本指纹/下载地址——契约漂移即报错，不静默吞字段）。失败不抛出，返回
// { ok: false, message }（中文引导）；成功返回 { ok: true, row }。
export async function resolveExtensionTarget(serverUrl, name, type) {
  const fetched = await fetchCatalogRows(serverUrl);
  if (!fetched.ok) return fetched;
  const matches = fetched.rows.filter(
    (r) => r.name === name && (type === undefined || r.type === type),
  );
  if (matches.length === 0) {
    return {
      ok: false,
      message: `市场已发布目录中未找到「${name}」；可调用 plugin_market 浏览全部已发布条目`,
    };
  }
  if (matches.length > 1) {
    return {
      ok: false,
      message: `「${name}」在技能与插件两类条目同名，请以 type 参数（skill/plugin）指明后重调`,
    };
  }
  const row = matches[0];
  if (
    typeof row.id !== 'string' ||
    row.id === '' ||
    typeof row.latest?.sha256 !== 'string' ||
    row.latest.sha256 === '' ||
    typeof row.latest?.downloadUrl !== 'string'
  ) {
    return {
      ok: false,
      message: '目录响应形态异常（服务端版本不匹配），请联系管理员核对服务端版本',
    };
  }
  return { ok: true, row };
}

// ── 共享段：匿名下载（downloadUrl 相对路径守卫——不信任绝对/外站形态）──────────
// 失败不抛出，返回 { ok: false, message }；成功返回 { ok: true, tarBuffer }。
// sha256 与目录登记的比对在两条事务体内各自执行（事务判据，非下载段职责）。
// 可选 onProgress（面板安装进度消费）：响应体流式逐块累计并按块回调——有合法
// content-length 回调 { received, total }（字节比例），无/非法回调 { received }（不定式）；
// 下载完成后再无回调；onProgress 缺省（含非函数）时零回调，返回形态与文案逐字不变。
export async function downloadExtensionTar(serverUrl, latest, onProgress) {
  if (!latest.downloadUrl.startsWith('/')) {
    return {
      ok: false,
      message: '目录条目下载地址形态异常（服务端版本不匹配），请联系管理员核对服务端版本',
    };
  }
  let res;
  try {
    res = await fetch(`${serverUrl}${latest.downloadUrl}`);
  } catch {
    return { ok: false, message: '企业服务不可达，请稍后重试或联系管理员' };
  }
  if (res.status !== 200) {
    return {
      ok: false,
      message: `下载失败（HTTP ${res.status}），请稍后重试或联系管理员`,
    };
  }
  // content-length 仅合法正整数构成 total 语义（缺席/非法走不定式——服务端静态托管
  // 恒带长度，本分支为防御面）
  const lengthValue = Number(res.headers.get('content-length'));
  const total = Number.isInteger(lengthValue) && lengthValue > 0 ? lengthValue : undefined;
  const notify = typeof onProgress === 'function' ? onProgress : null;
  let tarBuffer;
  try {
    tarBuffer = await streamBodyChunks(res, total, notify);
  } catch {
    return { ok: false, message: '下载内容读取失败，请重试' };
  }
  if (tarBuffer.length === 0 || tarBuffer.length > MAX_EXTENSION_BYTES) {
    return {
      ok: false,
      message: `下载内容体积异常（空或超过 ${Math.floor(MAX_EXTENSION_BYTES / 1048576)} MiB 上限），已中止安装`,
    };
  }
  return { ok: true, tarBuffer };
}

// 响应体流式读取（下载段私有）：reader 逐块累计，notify 按块回调累计字节（回调恒在
// 读取进行中、先于返回）。累计超 MAX_EXTENSION_BYTES 即中止读取（不整段载入后判定——
// 上限错误文案的判定仍由调用方统一执行，此处只保证不无界读入，且超限块后不再回调）。
// res.body 非流式形态（非常规运行时）回退一次性读取，终值等价。
async function streamBodyChunks(res, total, notify) {
  if (typeof res.body?.getReader !== 'function') {
    const whole = Buffer.from(await res.arrayBuffer());
    if (notify) {
      notify(total === undefined ? { received: whole.length } : { received: whole.length, total });
    }
    return whole;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let received = 0;
  let oversize = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value || value.length === 0) continue;
    chunks.push(value);
    received += value.length;
    if (received > MAX_EXTENSION_BYTES) {
      oversize = true;
      break;
    }
    if (notify) notify(total === undefined ? { received } : { received, total });
  }
  if (oversize) {
    try {
      await reader.cancel();
    } catch {
      // 取消失败不掩盖既定超限路径（reader 生命周期由流自身收尾）
    }
  }
  return Buffer.concat(chunks);
}

// ── 统一安装编排（plugin_install 的唯一域入口）────────────────────────────────
// 环境检查 → 目录解析 → 按条目类型分发：技能链（判定短路 confirmRequired → 下载 →
// 技能事务）；插件链（下载 → 插件事务，CLI 注入面透传）。安装恒取目录最新已发布版本
// （无版本参数——基线无降级消费语义，升级即装最新）。失败不抛出，返回
// { ok: false, message }；成功返回 { ok: true, value }（confirmRequired 形态或安装结果
// 形态）。可选 onProgress 为分相位进度回调：下载相位回调字节事实 { received, total? }
// （技能与插件两链共同的下载段按块回调）；插件链 CLI 相位经 applyPluginInstall 的
// onStage 转发启动事件 { phase: 'install' } 与行事件 { phase: 'install', line }；
// 技能链无 CLI 相位；判定、事务、CLI 事务之外的步骤无进度语义不回调。dshHome /
// serverUrl 缺省回退企业壳环境
//（DSH_HOME / ~/.dsh-enterprise
// config.json），显式传入即脱离会话独立运行（verify 脚本与单测的消费面）。
export async function installExtension(options = {}) {
  const dshHome = options.dshHome !== undefined ? options.dshHome : process.env.DSH_HOME;
  if (!dshHome) {
    return { ok: false, message: '未运行于企业壳环境（缺少 DSH_HOME），无法定位本机技能目录' };
  }
  const serverUrl = options.serverUrl !== undefined ? options.serverUrl : readServerUrl();
  if (!serverUrl) {
    return {
      ok: false,
      message: '企业服务地址未配置（~/.dsh-enterprise/config.json 缺 serverUrl），请检查企业壳安装',
    };
  }
  const name = typeof options.name === 'string' ? options.name.trim() : '';
  if (name === '') {
    return { ok: false, message: '缺少要安装的条目名称（target），无法安装' };
  }
  const type = options.type;
  if (type !== undefined && type !== 'skill' && type !== 'plugin') {
    return { ok: false, message: 'type 参数仅接受 skill 或 plugin' };
  }

  const target = await resolveExtensionTarget(serverUrl, name, type);
  if (!target.ok) return target;
  const row = target.row;
  const latest = row.latest;

  if (row.type === 'plugin') {
    const installProfile = coerceInstallProfile(options.profile);
    if (installProfile === null) {
      return { ok: false, message: '插件 profile 非法（仅接受 desktop 或 web），已中止安装' };
    }
    const installed = readLocalPluginVersion(dshHome, row.name, installProfile);
    if (installed !== null) {
      const cmp = comparePluginVersions(installed, latest.version);
      if (cmp !== null && cmp > 0) {
        return {
          ok: false,
          message: localAheadInstallRejectMessage(installed, latest.version),
        };
      }
    }
    const downloaded = await downloadExtensionTar(serverUrl, latest, options.onProgress);
    if (!downloaded.ok) return downloaded;
    return applyPluginInstall(
      dshHome,
      { name: row.name, entryId: row.id, version: latest.version, sha256: latest.sha256 },
      downloaded.tarBuffer,
      {
        profile: installProfile,
        cliPath: options.cliPath,
        execAdd: options.execAdd,
        timeoutMs: options.timeoutMs,
        onStage: typeof options.onProgress === 'function' ? options.onProgress : undefined,
      },
    );
  }

  // 技能链：判定短路（本机自建覆盖未确认 → 不下载不改动，confirmRequired 原样返回）
  const plan = planSkillInstall(dshHome, name, latest.version);
  if (plan.kind === 'local' && options.confirm !== true) {
    return { ok: true, value: confirmRequiredValue(name, latest.version) };
  }
  const downloaded = await downloadExtensionTar(serverUrl, latest, options.onProgress);
  if (!downloaded.ok) return downloaded;
  return applySkillInstall(
    dshHome,
    { name, entryId: row.id, version: latest.version, sha256: latest.sha256 },
    downloaded.tarBuffer,
    options.confirm === true,
  );
}
