/**
 * @file 插件域逻辑
 * @desc 插件分支全链：桌面 node_modules 包枚举、插件契约判定、候选列举（家族关联包随主包
 *   提交，不单列）、判型解析（域路由 → 家族路由 → 契约校验 → 版本预检）、提交字段装配与
 *   提交事务。登记为 draft 待管理员审核发布。名称与版本规则镜像服务端插件分支（宽松
 *   semver；npm 包名正则逐字一致），保证客户端预检结论与服务端接受面吻合。
 * @author felix-he
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { packPluginSource } from '../extension-pack.js';
import { isDirectory, isFile } from './env.js';
import { autoText, explicitText, resolveOrigin } from './fields.js';
import { postSubmit } from './http.js';
import { pluginNodeModulesRoot } from './profile.js';

// ── 插件分支：本机已安装的第三方插件包（profile node_modules）──────────────
// 探测根：$DSH_HOME/profiles/<profile>/node_modules（profile 缺省 desktop，仅 desktop
// 与 web）——官方插件管理器安装第三方插件时为实体复制（根直属真实目录）。
const NPM_PACKAGE_NAME_RE = /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;
const PLUGIN_VERSION_RE = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

// 桌面 node_modules 的包枚举面：根直属目录 + scope 目录（@xxx/）子层；dot 前缀条目
// （.bin/.pnpm）与非目录条目跳过（Dirent 判型不跟随链接——企业内部管理域的 junction
// 天然跳过，第三方包为真实目录入面）；package.json 不可读/不可解析或 name 非空字符串
// 缺失的条目跳过。返回 [{name, dir, pkg}]——name 取 package.json 声明（与 tar 布局、
// 提交元数据同源），含无插件契约的包（家族采集需要，候选过滤另行判定）。
function scanProfilePackages(dshHome, profile) {
  const root = pluginNodeModulesRoot(dshHome, profile);
  if (root === null) return [];
  let dirents;
  try {
    dirents = readdirSync(root, { withFileTypes: true });
  } catch {
    return []; // node_modules 根不存在或不可读 → 空枚举（企业壳未装第三方插件为常态）
  }
  const readPkg = (dir) => {
    try {
      return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    } catch {
      return undefined;
    }
  };
  const collect = (dir) => {
    const pkg = readPkg(dir);
    if (pkg && typeof pkg.name === 'string' && pkg.name !== '') return { name: pkg.name, dir, pkg };
    return null;
  };
  const packages = [];
  for (const entry of dirents) {
    if (entry.name.startsWith('.') || !entry.isDirectory()) continue;
    if (entry.name.startsWith('@')) {
      // scope 目录：子层才是包枚举面
      const scopeDir = join(root, entry.name);
      let children;
      try {
        children = readdirSync(scopeDir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const child of children) {
        if (child.name.startsWith('.') || !child.isDirectory()) continue;
        const found = collect(join(scopeDir, child.name));
        if (found) packages.push(found);
      }
    } else {
      const found = collect(join(root, entry.name));
      if (found) packages.push(found);
    }
  }
  return packages;
}

// 插件契约判定：package.json name/version 非空 + dsh.bundle.patch 指向包根
// cordis.patch.yml 且文件存在（依赖库如 yaml/zod 天然不满足）
function isPluginContractPackage(pkg, dir) {
  if (typeof pkg?.name !== 'string' || pkg.name === '') return false;
  if (typeof pkg?.version !== 'string' || pkg.version === '') return false;
  const patchRef = pkg?.dsh?.bundle?.patch;
  if (patchRef !== './cordis.patch.yml' && patchRef !== 'cordis.patch.yml') return false;
  return isFile(join(dir, 'cordis.patch.yml'));
}

// 市场对象过滤：官方域与企业内部管理域均非提交对象（官方包走管理员评估纳入企业装配；
// @local 域为企业套件自带插件与本机 preset——前者随发行物统一分发，后者走专家发布流）
function isMarketPluginPackage(entry) {
  return (
    isPluginContractPackage(entry.pkg, entry.dir) &&
    !entry.name.startsWith('@deepseek-ai/') &&
    !entry.name.startsWith('@local/')
  );
}

// ── 插件候选列举（合法件才入面；家族关联包随主包提交，不单列）──────────────
export function listPluginCandidates(dshHome, profile) {
  const packages = scanProfilePackages(dshHome, profile);
  const qualified = packages.filter(isMarketPluginPackage);
  const qualifiedNames = new Set(qualified.map((p) => p.name));
  const candidates = [];
  for (const p of qualified) {
    // 家族排除：名字为另一合格插件包名 +「-」前缀受害者（关联包，随主包一并提交）
    let isFamilyMember = false;
    for (const qn of qualifiedNames) {
      if (qn !== p.name && p.name.startsWith(`${qn}-`)) {
        isFamilyMember = true;
        break;
      }
    }
    if (isFamilyMember) continue;
    const summary = typeof p.pkg?.dshhub?.summary === 'string' ? p.pkg.dshhub.summary.trim() : '';
    const pkgDesc = typeof p.pkg?.description === 'string' ? p.pkg.description.trim() : '';
    candidates.push({ name: p.name, version: p.pkg.version, description: summary || pkgDesc });
  }
  candidates.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return candidates;
}

// ── 家族关联包采集（前缀规则，不读依赖图）──────────────────────────────────
// 主包 <mainName> 的关联包 = 枚举面内名字以「<mainName>-」开头的全部包（scoped 主包按
// 全名前缀；含无插件契约的包——provider 类关联包常无契约但属家族；官方/企业域包因
// scope 前缀不匹配天然排除）。依据：插件家族命名惯例即前缀归属，且能覆盖单独安装的
// 家族成员；依赖图推导覆盖面更窄且复杂度更高。
function collectSiblingPackages(packages, mainName) {
  const prefix = `${mainName}-`;
  return packages
    .filter((p) => p.name !== mainName && p.name.startsWith(prefix))
    .map((p) => ({ name: p.name, dir: p.dir }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

// ── 插件判型解析（三态：未命中走候选引导 / 命中但不可提交给原因 / 通过）─────
// 判定序：形态校验 → 目录探测 → 域路由 → 家族路由 → 契约校验 → 版本预检。
// 形态规则镜像服务端 npm 包名正则：路径形态输入、大写名、多段路径均不匹配 → miss
// （用户零概念负担，不报路径语法错误，统一给候选引导）。目录探测跟随链接（显式指定
// 时 junction 目标可用），与枚举扫描的 Dirent 判型（不跟随）有意不同。
export function resolvePluginTarget(dshHome, target, profile) {
  if (
    typeof target !== 'string' ||
    target === '' ||
    target === '.' ||
    target === '..' ||
    !NPM_PACKAGE_NAME_RE.test(target)
  ) {
    return { ok: false, miss: true };
  }
  const nmRoot = pluginNodeModulesRoot(dshHome, profile);
  if (nmRoot === null) return { ok: false, miss: true };
  const mainDir = join(nmRoot, ...target.split('/'));
  if (!isDirectory(mainDir)) return { ok: false, miss: true };
  if (target.startsWith('@deepseek-ai/')) {
    return {
      ok: false,
      miss: false,
      reason: '官方 DeepSeek 包不属于企业市场对象，如需引入请联系管理员评估纳入企业装配',
    };
  }
  if (target.startsWith('@local/')) {
    return {
      ok: false,
      miss: false,
      reason:
        '企业内部管理的包：专家（preset）请使用 preset_submit 走专家发布流；企业套件自带插件随发行物统一分发，无需提交到市场',
    };
  }
  let pkg;
  try {
    pkg = JSON.parse(readFileSync(join(mainDir, 'package.json'), 'utf8'));
  } catch {
    pkg = undefined;
  }
  // 家族路由先于契约校验：关联包常无插件契约（provider 类），按契约拒因引导不出主包
  const packages = scanProfilePackages(dshHome, profile);
  for (const qn of packages.filter(isMarketPluginPackage).map((p) => p.name)) {
    if (qn !== target && target.startsWith(`${qn}-`)) {
      return {
        ok: false,
        miss: false,
        reason: `「${target}」是「${qn}」家族的关联包，请提交主包 ${qn}（家族成员随主包一并提交）`,
      };
    }
  }
  if (!pkg || !isPluginContractPackage(pkg, mainDir)) {
    return {
      ok: false,
      miss: false,
      reason: '该包不含 DSH 插件契约（dsh.bundle.patch / cordis.patch.yml），可能是依赖库而非插件',
    };
  }
  if (typeof pkg.version !== 'string' || !PLUGIN_VERSION_RE.test(pkg.version)) {
    return {
      ok: false,
      miss: false,
      reason: `版本号「${pkg.version}」不是合法 semver，请修正 package.json 的 version 后重试`,
    };
  }
  const mainName = typeof pkg.name === 'string' && pkg.name !== '' ? pkg.name : target;
  const siblings = collectSiblingPackages(packages, mainName);
  return { ok: true, mainDir, pkg, siblings };
}

// ── 插件提交字段装配（服务端插件分支字段契约；违规抛中文 Error）─────────────
// 展示信息自动采集链（显式 > 包内声明）：dshhub.summary 优先于 package.json description
// （插件市场元数据比包描述更面向用户）。upstreamVersion 不自动填充——上游版本即所
// 提交包版本，冗余信息不采集。
export function assemblePluginSubmitFields({ packed, siblings, pkg, meta }) {
  const m = meta ?? {};
  const p = pkg ?? {};
  const dshhub = p.dshhub ?? {};
  const { origin, upstreamRepo } = resolveOrigin(m);
  const fields = { type: 'plugin', name: packed.mainName, version: packed.mainVersion, origin };
  if (upstreamRepo !== undefined) fields.upstreamRepo = upstreamRepo;
  const siblingNames = (siblings ?? [])
    .map((s) => s?.name)
    .filter((n) => typeof n === 'string' && n !== '');
  if (siblingNames.length > 0) fields.siblingPackages = JSON.stringify(siblingNames);
  const displayName =
    explicitText(m.displayName, 128, 'displayName') ?? autoText(dshhub.displayName, 128);
  if (displayName !== undefined) fields.displayName = displayName;
  const description =
    explicitText(m.description, 1024, 'description') ??
    autoText(dshhub.summary, 1024) ??
    autoText(p.description, 1024);
  if (description !== undefined) fields.description = description;
  const license = explicitText(m.license, 128, 'license') ?? autoText(p.license, 128);
  if (license !== undefined) fields.license = license;
  const upstreamVersion = explicitText(m.upstreamVersion, 64, 'upstreamVersion');
  if (upstreamVersion !== undefined) fields.upstreamVersion = upstreamVersion;
  return fields;
}

// ── 插件提交事务（打包 → 装配 → 上传；失败不抛出，返回中文引导）──────────────
export async function submitPlugin({ serverUrl, token, mainDir, siblingDirs, pkg, meta }) {
  let packed;
  try {
    packed = packPluginSource(mainDir, siblingDirs ?? []);
  } catch (err) {
    return { ok: false, message: `打包失败：${err instanceof Error ? err.message : String(err)}` };
  }
  // 关联包名单与 tar 布局同源：均取自各包 package.json 声明（打包已通过契约校验，此处必可读）
  let siblings;
  try {
    siblings = (siblingDirs ?? []).map((d) => ({
      name: JSON.parse(readFileSync(join(d, 'package.json'), 'utf8')).name,
      dir: d,
    }));
  } catch {
    return { ok: false, message: '打包失败：关联包 package.json 不可读' };
  }
  let fields;
  try {
    fields = assemblePluginSubmitFields({ packed, siblings, pkg, meta });
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
  const res = await postSubmit({
    serverUrl,
    token,
    fields,
    fileName: `${packed.mainName}.tar`,
    tarBuffer: packed.tarBuffer,
  });
  if (!res.ok) return res;
  const parsed = res.parsed;
  return {
    ok: true,
    value: {
      type: 'plugin',
      name: parsed?.name ?? packed.mainName,
      version: parsed?.version ?? packed.mainVersion,
      status: parsed?.status,
      sha256: parsed?.sha256 ?? packed.sha256,
      size: parsed?.size ?? packed.tarBuffer.length,
      ...(parsed?.idempotent ? { idempotent: true } : {}),
    },
  };
}
