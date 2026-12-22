/**
 * @file 消费浏览域
 * @desc plugin_market 工具的域逻辑：匿名目录拉取（GET /api/extensions——浏览与下载零凭据，
 *   与提交链的凭据面无关）、本机安装状态读取与目录装饰、关键词过滤、下架孤儿探测。
 *   状态判据按条目类型分化：技能 = $DSH_HOME/skills/<名称>/.market-install.json 安装标记
 *   （JSON 对象 { entryId, version }，技能安装事务写入；同名目录无标记属本机自建，按未安装
 *   呈现）；插件 = $DSH_HOME/profiles/<profile>/node_modules/<包名>/package.json 的 version
 *   （profile 缺省 desktop，仅 desktop 与 web）
 *   （市场装与自装官方生态在该面不可区分，如实按版本呈现，不做先后判定）。孤儿 = 本机有
 *   标记的技能名不在目录已发布技能名集合（条目可能已被管理员下架，警示不卸载）。模块保持
 *   纯 Node（node:fs / node:path / env.js 与全局 fetch），零 cordis 依赖——GUI 消费面板
 *   薄前端复用的前提。目录拉取与形态校验（fetchCatalogRows）为浏览与安装域共用实现
 *   （两端口径防漂移）；目录行键 id 经校验并由 decorateCatalog 透出（浏览/安装/详情
 *   三口同键）；MARKER_FILE 常量导出供安装域写侧使用（读写的单一命名源）。
 * @author felix-he
 */
/* global process, fetch */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { readServerUrl } from './env.js';
import { applyPluginInstallStateFlags } from './plugin-version.js';
import { pluginNodeModulesRoot } from './profile.js';

// 技能目录内的市场安装标记文件名（技能安装事务写入 entryId + 版本，兼作升级比对依据）
export const MARKER_FILE = '.market-install.json';

// ── 技能安装标记枚举（名字 → { entryId, version }）────────────────────────
// 只扫 skills 根直属目录层；标记非法（不可读 / 非 JSON / 非对象 / 缺 entryId 或 version）
// 静默跳过——损坏标记不毒化浏览。Map 承载名字键（目录名可为任意原型链敏感字符串）。
export function readSkillInstallMarkers(dshHome) {
  const markers = new Map();
  const skillsRoot = join(dshHome, 'skills');
  let dirents;
  try {
    dirents = readdirSync(skillsRoot, { withFileTypes: true });
  } catch {
    return markers; // skills 根不存在或不可读 → 无标记（未装任何市场技能为常态）
  }
  for (const entry of dirents) {
    if (!entry.isDirectory()) continue;
    let text;
    try {
      text = readFileSync(join(skillsRoot, entry.name, MARKER_FILE), 'utf8');
    } catch {
      continue; // 无标记（本机自建）→ 不入枚举
    }
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      continue;
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
    if (typeof parsed.entryId !== 'string' || parsed.entryId === '') continue;
    if (typeof parsed.version !== 'string' || parsed.version === '') continue;
    markers.set(entry.name, { entryId: parsed.entryId, version: parsed.version });
  }
  return markers;
}

// ── 本机插件版本读取（package.json version；不可读/无 version → null）────────
// scoped 包名按路径段展开（@scope/pkg → node_modules/@scope/pkg）；段守卫拒绝
// 目录穿越形态（名字面来自服务端目录，边界处仍不信任）。
export function readLocalPluginVersion(dshHome, name, profile) {
  if (typeof name !== 'string' || name === '') return null;
  const segments = name.split('/');
  if (segments.some((s) => s === '' || s === '.' || s === '..')) return null;
  const nmRoot = pluginNodeModulesRoot(dshHome, profile);
  if (nmRoot === null) return null;
  const pkgPath = join(nmRoot, ...segments, 'package.json');
  let pkg;
  try {
    pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  } catch {
    return null;
  }
  return typeof pkg?.version === 'string' && pkg.version !== '' ? pkg.version : null;
}

// ── 目录装饰（服务端目录行 × 本机状态 → 浏览输出）──────────────────────────
// 输入为匿名目录端点的 extensions 行（latest 即最新已发布版本）；entry 展示字段为空时
// 省略、状态字段按判据装配；排序 = 技能组在前、组内 name 升序（确定性）。未知 type 行
// 跳过（前向兼容——浏览面只呈现技能与插件两类）。孤儿仅技能域：插件安装态判据是本机
// 包版本，无标记通道（市场装与自装不可区分，不产生下架警示）。
export function decorateCatalog(rows, dshHome, profile) {
  const markers = readSkillInstallMarkers(dshHome);
  const publishedSkillNames = new Set(rows.filter((r) => r.type === 'skill').map((r) => r.name));
  const entries = [];
  for (const row of rows) {
    if (row.type !== 'skill' && row.type !== 'plugin') continue;
    const latestVersion = row.latest.version;
    const installedVersion =
      row.type === 'skill'
        ? (markers.get(row.name)?.version ?? null)
        : readLocalPluginVersion(dshHome, row.name, profile);
    const installed = installedVersion !== null;
    const entry = {
      id: row.id,
      type: row.type,
      name: row.name,
      ...(row.displayName ? { displayName: row.displayName } : {}),
      ...(row.description ? { description: row.description } : {}),
      latestVersion,
      sizeBytes: row.latest.size,
      installed,
    };
    if (installed) {
      entry.installedVersion = installedVersion;
      if (row.type === 'skill' && installedVersion !== latestVersion) entry.upgradable = true;
      else if (row.type === 'plugin')
        applyPluginInstallStateFlags(entry, installedVersion, latestVersion);
    }
    entries.push(entry);
  }
  entries.sort((a, b) => {
    const groupA = a.type === 'skill' ? 0 : 1;
    const groupB = b.type === 'skill' ? 0 : 1;
    if (groupA !== groupB) return groupA - groupB;
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });
  const orphaned = [];
  for (const [name, marker] of markers) {
    if (!publishedSkillNames.has(name)) {
      orphaned.push({ name, installedVersion: marker.version });
    }
  }
  orphaned.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { entries, orphaned };
}

// ── 关键词过滤（name/displayName/description 大小写不敏感子串）──────────────
// 空白 keyword 视同缺省（全量）；孤儿警示不受过滤影响（警示完整性优先）。
export function filterEntries(entries, keyword) {
  const kw = typeof keyword === 'string' ? keyword.trim().toLowerCase() : '';
  if (kw === '') return entries;
  return entries.filter((e) =>
    [e.name, e.displayName, e.description].some(
      (text) => typeof text === 'string' && text.toLowerCase().includes(kw),
    ),
  );
}

// ── 匿名目录拉取（浏览与安装域共用：同一端点、同一形态校验，两端口径不漂移）────────
// 失败不抛出，返回 { ok: false, message }（中文引导）；成功返回 { ok: true, rows }。
// 响应形态校验（契约漂移即报错，不静默吞字段）：extensions 数组内技能/插件行的消费
// 字段必须形态合法；未知 type 行交由装饰层跳过（前向兼容）。
export async function fetchCatalogRows(serverUrl) {
  let res;
  try {
    res = await fetch(`${serverUrl}/api/extensions`);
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
    return { ok: false, message: `目录拉取失败（HTTP ${res.status}），请联系管理员` };
  }
  const rows = parsed?.extensions;
  if (!Array.isArray(rows)) {
    return {
      ok: false,
      message: '目录响应形态异常（服务端版本不匹配），请联系管理员核对服务端版本',
    };
  }
  for (const row of rows) {
    if (row === null || typeof row !== 'object' || Array.isArray(row)) {
      return {
        ok: false,
        message: '目录响应形态异常（服务端版本不匹配），请联系管理员核对服务端版本',
      };
    }
    if (row.type !== 'skill' && row.type !== 'plugin') continue;
    if (
      typeof row.id !== 'string' ||
      row.id === '' ||
      typeof row.name !== 'string' ||
      row.name === '' ||
      row.latest === null ||
      typeof row.latest !== 'object' ||
      Array.isArray(row.latest) ||
      typeof row.latest.version !== 'string' ||
      row.latest.version === '' ||
      typeof row.latest.size !== 'number'
    ) {
      return {
        ok: false,
        message: '目录响应形态异常（服务端版本不匹配），请联系管理员核对服务端版本',
      };
    }
  }
  return { ok: true, rows };
}

// ── 浏览单入口（匿名拉取 → 形态校验 → 装饰 → 过滤 → note 装配）───────────────
// 失败不抛出，返回 { ok: false, message }（中文引导）；成功返回
// { ok: true, value: { entries, orphaned, note } }。dshHome / serverUrl 缺省回退
// 企业壳环境（DSH_HOME / ~/.dsh-enterprise config.json），显式传入即脱离会话独立
// 运行（verify 脚本与单测的消费面）。
export async function browseMarket(options = {}) {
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
  const keyword = typeof options.keyword === 'string' ? options.keyword.trim() : '';

  const fetched = await fetchCatalogRows(serverUrl);
  if (!fetched.ok) return fetched;

  const { entries, orphaned } = decorateCatalog(fetched.rows, dshHome, options.profile);
  const filtered = filterEntries(entries, keyword);
  const note =
    filtered.length > 0
      ? '调用 plugin_install 并提供 target=<名称> 即可安装或升级（技能热生效、插件新会话生效）；浏览与下载无需凭据'
      : keyword !== ''
        ? `关键词「${keyword}」未命中任何条目；可无参调用 plugin_market 浏览全部已发布条目`
        : '市场暂无已发布条目；本机有可共享的技能或插件时可调用 plugin_submit 提交（技能提交即发布）';
  return { ok: true, value: { entries: filtered, orphaned, note } };
}
