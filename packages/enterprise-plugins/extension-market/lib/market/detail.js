/**
 * @file 消费详情域
 * @desc 条目详情的消费域逻辑：匿名详情拉取（GET /api/extensions/:id——浏览/下载/详情
 *   同为零凭据面）、本机安装状态装饰与技能碰撞预检装配、详情单入口。详情键 = 条目 id
 *   （版本链权威键，与浏览域透出的目录行 id 同键）；版本链服务端按 createdAt desc
 *   返回，链首即最新。拉取与形态校验纪律与 fetchCatalogRows 同源：契约漂移即报错、
 *   不静默吞字段；versions 行未知 status 跳过（前向兼容），published 行的 version/
 *   size/sha256 消费字段非法即报错，detail 以过滤后的 published 版本链交付（装饰与
 *   安装消费同一链）。状态判据复用浏览域导出（技能 = 安装标记 / 插件 = node_modules
 *   包版本——浏览与详情两面同判据，防呈现不一致）；技能碰撞预检复用安装域
 *   planSkillInstall（详情呈现与安装确认同判据；插件安装态判据是本机包版本、无标记
 *   通道，collision 恒 null）。decorateEntryDetail 为纯函数（零网络，只读本机 fs）。
 *   模块纯 Node（node 内建 + 同包域模块 + 全局 fetch），零 cordis 依赖——GUI 消费
 *   面板薄前端复用的前提。
 * @author felix-he
 */
/* global process, fetch */
import { readServerUrl } from './env.js';
import { readLocalPluginVersion, readSkillInstallMarkers } from './catalog.js';
import { planSkillInstall } from './install.js';
import { applyPluginInstallStateFlags } from './plugin-version.js';

// ── 匿名详情拉取（GET /api/extensions/:id）──────────────────────────────────
// 失败不抛出，返回 { ok: false, message }（中文引导）；成功返回 { ok: true, detail }
// （detail 为原始解析对象，versions 已过滤为仅 published 行）。响应形态校验（契约
// 漂移即报错，不静默吞字段）：条目 id/type/name 与 versions 数组必须形态合法；
// versions 行未知 status 跳过（前向兼容），published 行的 version/size/sha256
// 消费字段非法即报错。
export async function fetchEntryDetail(serverUrl, id) {
  let res;
  try {
    res = await fetch(`${serverUrl}/api/extensions/${id}`);
  } catch {
    return { ok: false, message: '企业服务不可达，请稍后重试或联系管理员' };
  }
  let parsed = null;
  try {
    parsed = await res.json();
  } catch {
    // 非 JSON 体（如网关裸错误页）保持 null，按状态码/形态分支处理
  }
  if (res.status !== 200) {
    return { ok: false, message: `条目详情拉取失败（HTTP ${res.status}），请联系管理员` };
  }
  if (
    parsed === null ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    typeof parsed.id !== 'string' ||
    parsed.id === '' ||
    (parsed.type !== 'skill' && parsed.type !== 'plugin') ||
    typeof parsed.name !== 'string' ||
    parsed.name === '' ||
    !Array.isArray(parsed.versions)
  ) {
    return {
      ok: false,
      message: '目录响应形态异常（服务端版本不匹配），请联系管理员核对服务端版本',
    };
  }
  const published = [];
  for (const row of parsed.versions) {
    if (row === null || typeof row !== 'object' || Array.isArray(row)) {
      return {
        ok: false,
        message: '目录响应形态异常（服务端版本不匹配），请联系管理员核对服务端版本',
      };
    }
    if (row.status !== 'published') continue; // 未知 status 行跳过（前向兼容）
    if (
      typeof row.version !== 'string' ||
      row.version === '' ||
      typeof row.size !== 'number' ||
      typeof row.sha256 !== 'string' ||
      row.sha256 === ''
    ) {
      return {
        ok: false,
        message: '目录响应形态异常（服务端版本不匹配），请联系管理员核对服务端版本',
      };
    }
    published.push(row);
  }
  parsed.versions = published;
  return { ok: true, detail: parsed };
}

// ── 详情装饰（服务端详情 × 本机状态 → 详情输出）──────────────────────────────
// 纯函数（零网络，只读本机 fs），输入为 fetchEntryDetail 校验通过的 detail：状态判据
// 复用浏览域导出（技能 = 安装标记 / 插件 = node_modules 包版本，两面同判据）；
// latestVersion 取版本链首（服务端 createdAt desc，链首即最新）；upgradable 仅
// installed 时装配。collision 为技能条目专属碰撞预检（planSkillInstall 复用，与安装
// 确认同判据）：market → priorVersion 同报，local / fresh → 仅 kind；插件恒 null。
// entry 的展示字段缺席省略，versions 行透传服务端原行不裁剪。
export function decorateEntryDetail(detail, dshHome, profile) {
  const latestVersion = detail.versions[0].version;
  const installedVersion =
    detail.type === 'skill'
      ? (readSkillInstallMarkers(dshHome).get(detail.name)?.version ?? null)
      : readLocalPluginVersion(dshHome, detail.name, profile);
  const installed = installedVersion !== null;
  let collision = null;
  if (detail.type === 'skill') {
    const plan = planSkillInstall(dshHome, detail.name, latestVersion);
    collision =
      plan.kind === 'market'
        ? { kind: plan.kind, priorVersion: plan.priorVersion }
        : { kind: plan.kind };
  }
  const value = {
    entry: {
      id: detail.id,
      type: detail.type,
      name: detail.name,
      ...(detail.displayName ? { displayName: detail.displayName } : {}),
      ...(detail.description ? { description: detail.description } : {}),
      versions: detail.versions,
    },
    installed,
    latestVersion,
    collision,
  };
  if (installed) {
    value.installedVersion = installedVersion;
    if (detail.type === 'skill' && installedVersion !== latestVersion) value.upgradable = true;
    else if (detail.type === 'plugin')
      applyPluginInstallStateFlags(value, installedVersion, latestVersion);
  }
  return value;
}

// ── 详情单入口（环境回退 → 详情拉取 → 装饰）───────────────────────────────────
// 失败不抛出，返回 { ok: false, message }（中文引导）；成功返回 { ok: true, value }。
// dshHome / serverUrl 缺省回退企业壳环境（DSH_HOME / ~/.dsh-enterprise config.json），
// 显式传入即脱离会话独立运行（verify 脚本与单测的消费面）。id 为条目标识（版本链
// 权威键），非法形态在发网络前短路。
export async function describeMarketEntry(options = {}) {
  const dshHome = options.dshHome !== undefined ? options.dshHome : process.env.DSH_HOME;
  if (!dshHome) {
    return { ok: false, message: '未运行于企业壳环境（缺少 DSH_HOME），无法定位本机安装状态' };
  }
  const serverUrl = options.serverUrl !== undefined ? options.serverUrl : readServerUrl();
  if (!serverUrl) {
    return {
      ok: false,
      message: '企业服务地址未配置（~/.dsh-enterprise/config.json 缺 serverUrl），请检查企业壳安装',
    };
  }
  if (typeof options.id !== 'string' || options.id === '') {
    return { ok: false, message: '缺少条目标识（id），无法读取详情' };
  }

  const fetched = await fetchEntryDetail(serverUrl, options.id);
  if (!fetched.ok) return fetched;

  return { ok: true, value: decorateEntryDetail(fetched.detail, dshHome, options.profile) };
}
