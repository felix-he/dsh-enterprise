// 插件市场服务端验收：迁移与 DB 约束 + 提交登记/目录/详情/下载 API 契约。
// 本脚本覆盖：迁移连续应用幂等、两表三枚举存在性与枚举值完整、DB 约束行为（唯一键/CHECK/
// NOT NULL/FK/跨 type 同名/合法行读回往返）；经 buildApp inject 走真实 API 面——提交凭据链
// （开放铸造 + 与 preset 域 scope 隔离双向对照）、插件提交三分支（首提/同内容幂等/异内容 409）、
// upstream 元数据往返、技能自增序号（提交即发布 + 历史内容重现开新版本）、目录/详情/下载三视图
// （匿名仅 published、admin 全链实名归因、draft 不外泄）、契约校验拒绝矩阵与体积上限；末段以插件
// 侧提交域函数（候选/解析/装配/multipart）构造真实提交，证明技能与插件两类 wire-format 与服务端
// 契约一致——插件分支覆盖桌面 node_modules 发现面（候选三过滤 + 家族前缀采集含无契约关联包）、
// dshhub 元数据自动采集链与 draft 版本语义（匿名目录缺席 + admin 详情往返 + 幂等/版本冲突）；
// 治理流契约段覆盖 admin publish / unpublish 版本状态机（draft 发布进目录、幂等重发、下架止血、
// draft 拒下架、非 admin 403）、红线与兼容两道机器闸门（422 形态、版本保持 draft、兼容判定按
// 企业桌面版本锚环境自适应二分）、admin 详情审核信息面增补（dshhub 与 compatibilityCheck，
// 匿名视图与技能行零增补）与技能治理路径（unpublish → 幂等 → 重新上架）；admin 列表契约段
// 覆盖管理页数据源（draft-only 条目对 admin 可见而匿名目录缺席、upstream 来源元数据与提交者
// 归因 username 回落往返、发布/下架后列表版本状态联动、非 admin 会话 403 与匿名 401）；消费
// 浏览契约段覆盖插件侧 browseMarket 对真 server 的真实 HTTP 往返（临时端口监听而非 inject——
// 匿名目录 × 本机安装状态矩阵 + 孤儿警示 + 关键词过滤 + entry 字段集合精确断言）；技能安装契约段
// 覆盖插件侧 installExtension 对真 server 的真实下载安装全链（安装/升级清残留/幂等重装 + 本机自建
// 确认两路 + 同名歧义与 type 消歧 + 未命中引导 + 事务级防护（指纹失败目录原样、根名
// 不符拒绝）+ browseMarket 复核安装后状态翻转 + type 消歧命中插件进插件链（verify 进程非桌面宿主
// → CLI 定位失败诚实错误）；插件安装契约段覆盖插件侧 installExtension 插件分支对真 server 的
// 真实下载链（CLI 注入假执行器按 package/ 布局物化暂存 tar——bundled 落位模拟与 cli-tar 转换
// 产物端到端校验：安装/升级同路径/幂等三链 + 契约形状（暂存路径/命令参数/DSH_HOME）+ 暂存
// tar 形态（package/ 前缀 + bundleDependencies 注入）+ CLI 失败与读回核验诚实失败 +
// browseMarket 复核；真实官方通道行为由真机走查覆盖——真机走查发现命令形状缺陷已修
// （plugin 子命令不可省：裸 --profile desktop 走 boot 命令面对 desktop profile 硬拒）；
// 面板段（收尾增量）覆盖 market-panel 的 locale 双语键面（zh/en panel 段双向一致 + meta
// 双语在场 + 值非空）、构建产物 locale 接线（inject 字面量 / 注册调用 / 双语文案内联样例 /
// 冠名 load id）、builder 发行物接线（presets 双包就位 + insert 块 stamp 与两包
// package.json version 动态一致——契约值动态取值纪律）与详情域真 server 网络面（单测不发
// 网络、网络面归本脚本：describeMarketEntry published 过滤与输出键集合 + decorateEntryDetail
// 本机三态矩阵——技能市场标记可升级 / 本机自建同名碰撞 / fresh 未装 + 插件包版本读回）；
// 面板 GUI 交互行为由真机走查覆盖（市场面板增量先例）。
// 纪律：DB 为共享开发库（.env DATABASE_URL）——测试行全部带 verifym1c 后缀防撞名（wire-format
// 契约段用 verifym1d 前缀、插件分支契约段用 verifym1e 前缀、治理流契约段用 verifym1f 前缀、
// admin 列表契约段用 verifym1g 前缀、消费浏览契约段用 verifym2b 前缀、技能安装契约段用
// verifym2c 前缀、插件安装契约段用 verifym2d 前缀、面板段用 verifym3e 前缀），
// finally 按各段后缀定位全量清理（版本
// 行 → 条目行 → bundle 文件 → 空目录），preset 域只读对照不写数据；测试夹具 tar 由 shared 扩展打包器
// 生成（与安装消费侧同一契约），wire-format 段夹具另经插件侧 vendored 打包器产出。用法：
// pnpm verify:extension-market
import '../src/env.js';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  rmdirSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { and, eq, inArray, like, or } from 'drizzle-orm';
import {
  buildArtifact,
  MAX_EXTENSION_BYTES,
  packPluginSource,
  packSkillDir,
  packTar,
  resolveTrimPlaceholders,
  uuidv7,
} from '@dsh-enterprise/shared';
import { db } from '../src/db/index.js';
import {
  accounts,
  extensions,
  extensionVersions,
  sessions,
  submitCredentials,
} from '../src/db/schema.js';
import { buildApp } from '../src/app.js';
import { applyMigrations } from './apply-migrations.js';
import { dataDir, extensionBundleAbsPath } from '../src/extensions/store.js';
import { latestArtifactDesktopVersion } from '../src/updates/routes.js';
// 插件侧提交域逻辑与 vendored 打包器（跨包零依赖 JS——比照 enterprise-publish/lib/pack.js 的
// 跨包先例静态导入；该侧暂无 d.ts 声明，按各行说明抑制解析报错，契约以运行时真实调用为准）
// @ts-expect-error 零依赖 JS 模块无类型声明（运行时验收消费，导出形态由本脚本断言覆盖）
import * as market from '../../enterprise-plugins/extension-market/lib/market.js';
// @ts-expect-error 同上——vendored 打包器同为零依赖 JS、无类型声明
import * as marketPack from '../../enterprise-plugins/extension-market/lib/extension-pack.js';

const results: string[] = [];
const check = (name: string, cond: boolean): void => {
  const line = `${cond ? 'PASS' : 'FAIL'}  ${name}`;
  results.push(line);
  console.log(line); // 即时输出：中途异常时已见进度
  if (!cond) process.exitCode = 1;
};

const adminUsername = process.env.ADMIN_USERNAME;
const adminPassword = process.env.ADMIN_PASSWORD;
if (!adminUsername || !adminPassword) {
  console.error('缺少 ADMIN_USERNAME / ADMIN_PASSWORD 环境变量。');
  process.exit(1);
}

// 测试行防撞名（共享库）：主段条目名/账号名携带 verifym1c、wire-format 契约段携带 verifym1d，
// 清理按两段后缀 like 定位
const SUFFIX = 'verifym1c';
const DB_SKILL_NAME = `ext-skill-${SUFFIX}`; // DB 约束用例技能条目（跨 type 同名用例重用此名）
const DB_PLUGIN_NAME = `ext-plugin-${SUFFIX}`; // DB 约束用例插件条目
const PLUGIN_A = 'verifym1c-plugin-a'; // 插件三分支用例（original，draft-only）
const PLUGIN_UP = 'verifym1c-plugin-up'; // upstream 插件用例（元数据往返）
const SIBLING_PKG = 'verifym1c-sibling-b'; // upstream 插件关联包（tar 内 node_modules 布局 + 元数据数组）
const SKILL_A = 'verifym1c-skill-a'; // 技能自增序号用例
const USER = 'verifym1c-user'; // 测试普通账号（不设 displayName——admin 详情视图 displayName 回落断言用）
const USER_PASSWORD = 'verifym1c-pass-1';
const SUBMITTER_ID = uuidv7(); // DB 约束用例版本行归因（不设 FK，任意 uuid 即可）
const FAKE_SHA = 'ab'.repeat(32); // 64 位假 hex（sha256 列语义占位——DB 用例不落盘真实文件）
const SUFFIX_WIRE = 'verifym1d'; // wire-format 契约段测试标识（独立后缀防撞名，清理同覆盖）
const MARKET_SKILL = 'verifym1d-skill'; // wire-format 段技能条目名（含段后缀，随清理定位）
const MARKET_SKILL_DESC = '插件市场提交事务验收技能'; // wire-format 段夹具 frontmatter description
const SUFFIX_PLUGIN = 'verifym1e'; // 插件分支契约段测试标识（独立后缀防撞名，清理同覆盖）
const MARKET_PLUGIN_MAIN = 'verifym1e-plugin-main'; // 插件分支主包名（家族 = 该名前缀的全部夹具包）
const SUFFIX_GOV = 'verifym1f'; // 治理流契约段测试标识（独立后缀防撞名，清理同覆盖）
const GOV_PLUGIN = 'verifym1f-gov-plugin'; // 治理状态机用例插件（干净夹具携带 dshhub，审核信息面共用）
const GOV_PLUGIN_DRAFT = 'verifym1f-draft-plugin'; // draft 拒下架用例插件（登记后保持 draft）
const GOV_REDLINE_PLUGIN = 'verifym1f-redline-plugin'; // 红线闸门用例插件（tar 内含凭据文件）
const GOV_INCOMPAT_PLUGIN = 'verifym1f-incompat-plugin'; // 兼容闸门用例插件（声明 "<0.0.1" 越界范围）
const GOV_SKILL = 'verifym1f-gov-skill'; // 技能治理路径用例技能
const SUFFIX_ADMIN = 'verifym1g'; // admin 列表契约段测试标识（独立后缀防撞名，清理同覆盖）
const ADMIN_LIST_PLUGIN = 'verifym1g-admin-plugin'; // admin 列表用例插件（draft-only 可发现 + 元数据归因往返 + 状态联动）
const ADMIN_LIST_SIBLING = 'verifym1g-sibling-a'; // admin 列表用例插件关联包（siblingPackages 元数据往返）
const SUFFIX_BROWSE = 'verifym2b'; // 消费浏览契约段测试标识（独立后缀防撞名，清理同覆盖）
const BROWSE_SKILL = 'verifym2b-skill-a'; // 消费段技能用例（两版本 + 本机标记 v1 → 可升级）
const BROWSE_SKILL2 = 'verifym2b-skill-b'; // 消费段未装用例（本机无目录无标记 → 未安装）
const BROWSE_PLUGIN = 'verifym2b-plugin-a'; // 消费段插件用例（发布版 + 本机包同版本 → 已安装）
const BROWSE_ORPHAN = 'verifym2b-orphan-skill'; // 消费段孤儿标记（名字不在目录 → 下架警示）
const SUFFIX_INSTALL = 'verifym2c'; // 技能安装契约段测试标识（独立后缀防撞名，清理同覆盖）
const INSTALL_SKILL = 'verifym2c-skill-a'; // 安装链用例（两版本：全新安装 → 升级清残留 → 幂等重装）
const INSTALL_SKILL_B = 'verifym2c-skill-b'; // 确认两路用例（本机自建同名 → 未确认中止 → 确认覆盖）
const INSTALL_DUP = 'verifym2c-dup-name'; // 技能-插件同名对（歧义引导 + type 消歧两路）
const SUFFIX_PLUGIN_INSTALL = 'verifym2d'; // 插件安装契约段测试标识（独立后缀防撞名，清理同覆盖）
const PINSTALL_PLUGIN = 'verifym2d-plugin-a'; // 插件安装链用例（家族主包，两版本：安装 → 升级同路径 → 幂等）
const PINSTALL_SIBLING = 'verifym2d-plugin-a-strategy'; // 插件安装链家族关联包（bundled 落位 + siblingPackages 往返）
const SUFFIX_PANEL = 'verifym3e'; // 面板段测试标识（独立后缀防撞名，清理同覆盖）
const PANEL_SKILL = 'verifym3e-skill-a'; // 面板段详情技能用例（两版本 + 本机市场标记 v1 → upgradable + collision market）
const PANEL_SKILL_LOCAL = 'verifym3e-skill-b'; // 面板段本机自建碰撞用例（目录同名无标记 → collision local）
const PANEL_SKILL_FRESH = 'verifym3e-skill-c'; // 面板段未装用例（本机无目录 → collision fresh）
const PANEL_PLUGIN = 'verifym3e-plugin-a'; // 面板段详情插件用例（本机包 v0.9.0 落后目录 v1.0.0 → upgradable）

// 测试条目名过滤（各段测试后缀任一命中）——全量清理与测后残留断言共用
const testEntryNameLike = () =>
  or(
    like(extensions.name, `%${SUFFIX}%`),
    like(extensions.name, `%${SUFFIX_WIRE}%`),
    like(extensions.name, `%${SUFFIX_PLUGIN}%`),
    like(extensions.name, `%${SUFFIX_GOV}%`),
    like(extensions.name, `%${SUFFIX_ADMIN}%`),
    like(extensions.name, `%${SUFFIX_BROWSE}%`),
    like(extensions.name, `%${SUFFIX_INSTALL}%`),
    like(extensions.name, `%${SUFFIX_PLUGIN_INSTALL}%`),
    like(extensions.name, `%${SUFFIX_PANEL}%`),
  );

// 全量清理：按 name 后缀定位测试条目 → 先收集版本行 bundlePath 与条目 id → 删版本行（FK 挂条目）→
// 删条目行 → unlink 各 bundle 文件（含 DB 直插用例的假路径，不存在即忽略）→ 尽力清空 extensions/<id> 目录
const cleanupTestData = async (): Promise<void> => {
  const entryRows = await db
    .select({ id: extensions.id })
    .from(extensions)
    .where(testEntryNameLike());
  if (entryRows.length === 0) return;
  const entryIds = entryRows.map((r) => r.id);
  const versionRows = await db
    .select({ bundlePath: extensionVersions.bundlePath })
    .from(extensionVersions)
    .where(inArray(extensionVersions.extensionId, entryIds));
  await db.delete(extensionVersions).where(inArray(extensionVersions.extensionId, entryIds));
  await db.delete(extensions).where(inArray(extensions.id, entryIds));
  for (const v of versionRows) rmSync(extensionBundleAbsPath(v.bundlePath), { force: true });
  for (const id of entryIds) {
    try {
      rmdirSync(join(dataDir(), 'extensions', id)); // 仅空目录可删：非空/不存在忽略（尽力清理）
    } catch {
      // 目录非空或不存在：不阻塞清理主流程
    }
  }
};

// multipart 拼装（Buffer 形态——字符串 payload 经 UTF-8 编码会破坏二进制，verify-preset-submit 实证）；
// 仅输出提供的字段（省略字段不发送），bundle 为 null 时产出空表单体（认证先于 body 消费的对照用例）
const BOUNDARY = '---------------------------extv';

interface SubmitFields {
  type?: string;
  name?: string;
  version?: string;
  displayName?: string;
  description?: string;
  origin?: string;
  upstreamRepo?: string;
  upstreamVersion?: string;
  license?: string;
  siblingPackages?: string; // JSON 数组字符串（插件家族关联包名）
}

function multipartForm(fields: SubmitFields, bundle: Buffer | null): Buffer {
  const parts: Buffer[] = [];
  const field = (name: string, value: string) =>
    parts.push(
      Buffer.from(
        `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
        'utf8',
      ),
    );
  for (const [name, value] of Object.entries(fields)) {
    if (value !== undefined) field(name, value);
  }
  if (bundle !== null) {
    parts.push(
      Buffer.from(
        `--${BOUNDARY}\r\nContent-Disposition: form-data; name="bundle"; filename="b.tar"\r\nContent-Type: application/octet-stream\r\n\r\n`,
        'utf8',
      ),
      bundle,
      Buffer.from(`\r\n--${BOUNDARY}--\r\n`, 'utf8'),
    );
  } else {
    parts.push(Buffer.from(`--${BOUNDARY}--\r\n`, 'utf8'));
  }
  return Buffer.concat(parts);
}

async function login(username: string, password: string): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username, password },
  });
  if (res.statusCode !== 200) throw new Error(`登录失败 ${username}（HTTP ${res.statusCode}）`);
  return res.json().token as string;
}

// ── 夹具：shared 扩展打包器生成扩展条目 tar（契约与安装消费侧同源）────────────
// 插件主包目录：package.json 按打包器实际校验契约构造（name/version 非空 +
// dsh.bundle.patch 指向包根 cordis.patch.yml 且文件存在）；marker 制造内容差异驱动 sha256 差异
function buildPluginDir(name: string, marker: string): string {
  const root = mkdtempSync(join(tmpdir(), 'ent-ext-plugin-'));
  writeFileSync(
    join(root, 'package.json'),
    `${JSON.stringify({ name, version: '1.0.0', dsh: { bundle: { patch: './cordis.patch.yml' } } }, null, 2)}\n`,
    'utf8',
  );
  writeFileSync(join(root, 'cordis.patch.yml'), `- insert: []\n# ${marker}\n`, 'utf8');
  return root;
}

// 关联包目录：仅 name 契约（version 不作要求——主包为家族版本权威）
function buildSiblingDir(name: string): string {
  const root = mkdtempSync(join(tmpdir(), 'ent-ext-sibling-'));
  writeFileSync(join(root, 'package.json'), `${JSON.stringify({ name }, null, 2)}\n`, 'utf8');
  writeFileSync(join(root, 'index.js'), '// sibling\n', 'utf8');
  return root;
}

// 技能目录：根直属 SKILL.md（目录 basename 即技能名）；marker 制造内容差异驱动序号推进。
// 返回技能目录本身（非其父目录）——packSkillDir 以 basename 取技能名
function buildSkillDir(name: string, marker: string): string {
  const root = mkdtempSync(join(tmpdir(), 'ent-ext-skill-'));
  const skill = join(root, name);
  mkdirSync(skill, { recursive: true });
  writeFileSync(
    join(skill, 'SKILL.md'),
    `---\nname: ${name}\n---\n\n# ${name}\n\n${marker}\n`,
    'utf8',
  );
  return skill;
}

// 治理段插件夹具目录：既有插件夹具形态 + dshhub 市场元数据声明（审核信息面往返与兼容闸门用例）
function buildGovernPluginDir(
  name: string,
  dshhub: Record<string, unknown>,
  marker: string,
): string {
  const root = mkdtempSync(join(tmpdir(), 'ent-ext-govern-'));
  writeFileSync(
    join(root, 'package.json'),
    `${JSON.stringify(
      { name, version: '1.0.0', dsh: { bundle: { patch: './cordis.patch.yml' } }, dshhub },
      null,
      2,
    )}\n`,
    'utf8',
  );
  writeFileSync(join(root, 'cordis.patch.yml'), `- insert: []\n# ${marker}\n`, 'utf8');
  return root;
}

// 目录/详情响应形态（消费侧契约；匿名视图无 submittedBy 字段）
interface CatalogEntry {
  id: string;
  type: string;
  name: string;
  displayName: string | null;
  description: string | null;
  latest: { version: string; sha256: string; size: number; createdAt: string; downloadUrl: string };
}

interface DetailVersion {
  version: string;
  status: string;
  sha256: string;
  size: number;
  origin: string;
  upstreamRepo: string | null;
  upstreamVersion: string | null;
  license: string | null;
  siblingPackages: string[] | null;
  downloadUrl: string | null;
  submittedBy?: { id: string; displayName: string };
  // admin 插件版本行增补（审核信息面；技能行与匿名行缺席）
  dshhub?: Record<string, unknown> | null;
  compatibilityCheck?: {
    anchor: string | null;
    range: string | null;
    parsed: boolean;
    satisfied: boolean | null;
  };
  scan?: 'clean' | 'violations' | 'unpack_failed';
  violations?: Array<{ path: string; rule: string }>;
  skillDocument?: {
    body: string | null;
    modelInvocation: string;
    userInvocable: string;
  };
}

interface DetailBody {
  id: string;
  type: string;
  name: string;
  versions: DetailVersion[];
}

// admin 列表响应形态（管理页数据源契约）：版本行为 DB 字段全量 + 归因结构，
// 零 tar 解包——无 dshhub / compatibilityCheck / downloadUrl 字段
interface AdminListVersion {
  version: string;
  status: string;
  sha256: string;
  size: number;
  createdAt: string;
  origin: string;
  upstreamRepo: string | null;
  upstreamVersion: string | null;
  license: string | null;
  siblingPackages: string[] | null;
  submittedBy: { id: string; displayName: string };
}

interface AdminListEntry {
  id: string;
  type: string;
  name: string;
  displayName: string | null;
  description: string | null;
  createdAt: string;
  updatedAt: string;
  versions: AdminListVersion[];
}

const app = await buildApp();

// admin 铸造行快照（finally 回收）：脚本内会替 admin 铸造 preset:submit 凭据（scope 隔离对照用），
// admin 是共享真账号，其凭据行不属于测试数据——快照外的新铸行必须回收，防止凭据行累积泄漏
let adminId: string | null = null;
const prevAdminCredIds = new Set<string>();
// wire-format 段 tmp 夹具根（mkdtemp 产物；finally 兜底删除——段内抛错亦不残留）
let marketFixtureRoot: string | null = null;
// 插件分支契约段 tmp 夹具根（模拟企业 home：桌面 node_modules 包发现面；finally 兜底删除）
let marketPluginFixtureRoot: string | null = null;
// 消费浏览段 tmp 夹具根（模拟企业 home：技能安装标记 + 桌面 node_modules 本机包 + 种子目录）
let marketBrowseFixtureRoot: string | null = null;
// 技能安装段 tmp 夹具根（模拟企业 home：本机自建目录 + 安装落位面 + 防护用例种子；finally 兜底删除）
let marketInstallFixtureRoot: string | null = null;
// 插件安装段 tmp 夹具根（模拟企业 home：CLI 假执行器 bundled 落位面 + .market-cache 暂存；finally 兜底删除）
let marketPluginInstallFixtureRoot: string | null = null;
// 面板段 tmp 夹具根（模拟企业 home：详情装饰三态面）；finally 兜底删除
let marketPanelFixtureRoot: string | null = null;
// 面板段 builder 断言临时构建目录（buildArtifact 产物；finally 兜底删除）
let marketPanelBuildDir: string | null = null;

// 提交通道统一入口：Bearer extension:submit 凭据 + multipart 载体 → { status, body }（非 JSON 体容错空对象）
async function postSubmit(
  token: string | null,
  fields: SubmitFields,
  bundle: Buffer | null,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const headers: Record<string, string> = {
    'content-type': `multipart/form-data; boundary=${BOUNDARY}`,
  };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await app.inject({
    method: 'POST',
    url: '/api/extensions/submit',
    headers,
    payload: multipartForm(fields, bundle),
  });
  let body: Record<string, unknown> = {};
  try {
    body = res.json() as Record<string, unknown>;
  } catch {
    // 非 JSON 体保持空
  }
  return { status: res.statusCode, body };
}

// 治理端点统一入口（admin 与普通身份经 headers 区分）→ { status, body }（非 JSON 体容错空对象）
async function governAction(
  action: 'publish' | 'unpublish',
  id: string | undefined,
  version: string,
  headers: Record<string, string>,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await app.inject({
    method: 'POST',
    url: `/api/extensions/${id}/versions/${version}/${action}`,
    headers,
  });
  let body: Record<string, unknown> = {};
  try {
    body = res.json() as Record<string, unknown>;
  } catch {
    // 非 JSON 体保持空
  }
  return { status: res.statusCode, body };
}

// 匿名目录按名定位条目（治理可见性断言复用）：ok = 目录请求成功且可解析，缺席即 entry undefined
async function catalogEntryByName(
  name: string,
): Promise<{ ok: boolean; entry: CatalogEntry | undefined }> {
  const res = await app.inject({ method: 'GET', url: '/api/extensions' });
  if (res.statusCode !== 200) return { ok: false, entry: undefined };
  try {
    const entries = (res.json() as { extensions: CatalogEntry[] }).extensions;
    return { ok: true, entry: entries.find((e) => e.name === name) };
  } catch {
    return { ok: false, entry: undefined };
  }
}

// 详情版本链读取（admin 面经 headers 传入、匿名省略）→ { ok, rows }（失败/解析异常 ok=false、rows 空）
async function detailRows(
  id: string | undefined,
  headers?: Record<string, string>,
): Promise<{ ok: boolean; rows: DetailVersion[] }> {
  const res = await app.inject({ method: 'GET', url: `/api/extensions/${id}`, headers });
  if (res.statusCode !== 200) return { ok: false, rows: [] };
  try {
    return { ok: true, rows: (res.json() as DetailBody).versions };
  } catch {
    return { ok: false, rows: [] };
  }
}

async function versionReview(
  id: string | undefined,
  version: string,
  headers?: Record<string, string>,
): Promise<{ ok: boolean; status: number; body: Record<string, unknown> }> {
  const res = await app.inject({
    method: 'GET',
    url: `/api/extensions/${id}/versions/${encodeURIComponent(version)}/review`,
    headers,
  });
  try {
    return {
      ok: res.statusCode === 200,
      status: res.statusCode,
      body: res.json() as Record<string, unknown>,
    };
  } catch {
    return { ok: false, status: res.statusCode, body: {} };
  }
}

// admin 列表端点读取（headers 缺省即匿名）→ { ok, status, entries }：
// 200 且可解析 ok=true；非 2xx（含 403）ok=false 且保留原始状态码；解析异常 entries 空
async function adminListEntries(
  headers?: Record<string, string>,
): Promise<{ ok: boolean; status: number; entries: AdminListEntry[] }> {
  const res = await app.inject({ method: 'GET', url: '/api/extensions/admin', headers });
  try {
    const body = res.json() as { extensions?: AdminListEntry[] };
    return {
      ok: res.statusCode === 200 && Array.isArray(body.extensions),
      status: res.statusCode,
      entries: body.extensions ?? [],
    };
  } catch {
    return { ok: false, status: res.statusCode, entries: [] };
  }
}

try {
  // ── A. 迁移幂等（连续两次应用均无错）──
  let migrationsOk = true;
  try {
    await applyMigrations();
    await applyMigrations();
  } catch (err) {
    migrationsOk = false;
    console.error('[verify] applyMigrations 异常：', err);
  }
  check('迁移幂等-连续两次 applyMigrations() 无错', migrationsOk);

  // ── A. 存在性（两表 + 三枚举值完整）──
  const reg = await db.execute<{ extensions_exists: boolean; extension_versions_exists: boolean }>(
    "SELECT to_regclass('public.extensions') IS NOT NULL AS extensions_exists, " +
      "to_regclass('public.extension_versions') IS NOT NULL AS extension_versions_exists",
  );
  check('存在性-extensions 表就位（to_regclass 非空）', reg.rows[0]?.extensions_exists === true);
  check(
    '存在性-extension_versions 表就位（to_regclass 非空）',
    reg.rows[0]?.extension_versions_exists === true,
  );
  const enumRows = await db.execute<{ typname: string; labels: string[] }>(
    `SELECT t.typname, array_agg(e.enumlabel::text ORDER BY e.enumsortorder) AS labels ` +
      `FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid ` +
      `WHERE t.typname IN ('extension_type', 'extension_version_status', 'extension_origin') GROUP BY t.typname`,
  );
  const enumMap = new Map(enumRows.rows.map((r) => [r.typname, r.labels]));
  check(
    '存在性-extension_type 枚举值完整（plugin/skill）',
    JSON.stringify(enumMap.get('extension_type')) === JSON.stringify(['plugin', 'skill']),
  );
  check(
    '存在性-extension_version_status 枚举值完整（draft/published/unpublished）',
    JSON.stringify(enumMap.get('extension_version_status')) ===
      JSON.stringify(['draft', 'published', 'unpublished']),
  );
  check(
    '存在性-extension_origin 枚举值完整（original/upstream）',
    JSON.stringify(enumMap.get('extension_origin')) === JSON.stringify(['original', 'upstream']),
  );

  // 自愈：上次异常中断的残留测试数据先行清理（防 (type, name) 撞名使本批断言失真）
  await cleanupTestData();

  // ── A. 约束行为断言 ──
  // 违规写入预期被拒：drizzle insert 抛错即 PASS（构造行除待测约束外其余字段全部合法，拒绝原因即待测约束）
  const expectRejected = async (name: string, run: () => Promise<unknown>): Promise<void> => {
    let rejected = false;
    try {
      await run();
    } catch {
      rejected = true;
    }
    check(name, rejected);
  };

  // 合法技能条目 + 合法版本行全链写入（status 省略验默认 draft；origin=original 无 repo 合法性在此证明）
  const skillEntryId = uuidv7();
  await db.insert(extensions).values({ id: skillEntryId, type: 'skill', name: DB_SKILL_NAME });
  const skillVersionId = uuidv7();
  await db.insert(extensionVersions).values({
    id: skillVersionId,
    extensionId: skillEntryId,
    version: '1',
    sha256: FAKE_SHA,
    bundlePath: `extensions/test-${SUFFIX}.tar`,
    bundleSize: 123,
    origin: 'original',
    submittedBy: SUBMITTER_ID,
  });
  const [skillEntry] = await db.select().from(extensions).where(eq(extensions.id, skillEntryId));
  const [skillVersion] = await db
    .select()
    .from(extensionVersions)
    .where(eq(extensionVersions.id, skillVersionId));
  check(
    '约束-合法技能条目+版本行全链写入（读回 status 默认 draft、siblingPackages null、来源元数据往返一致）',
    skillEntry?.type === 'skill' &&
      skillEntry?.name === DB_SKILL_NAME &&
      skillEntry?.displayName == null &&
      skillVersion?.status === 'draft' &&
      skillVersion?.sha256 === FAKE_SHA &&
      skillVersion?.bundlePath === `extensions/test-${SUFFIX}.tar` &&
      skillVersion?.bundleSize === 123 &&
      skillVersion?.origin === 'original' &&
      skillVersion?.upstreamRepo == null &&
      skillVersion?.upstreamVersion == null &&
      skillVersion?.license == null &&
      skillVersion?.siblingPackages == null &&
      skillVersion?.submittedBy === SUBMITTER_ID,
  );

  // 同 (type, name) 重插 → 唯一索引拒绝
  await expectRejected('约束-同 (type,name) 重插被拒（extensions_type_name_uq）', () =>
    db.insert(extensions).values({ id: uuidv7(), type: 'skill', name: DB_SKILL_NAME }),
  );

  // 跨 type 同名 → 合法（两类来源与安装位置不相交，同名非同一对象）
  const crossTypeId = uuidv7();
  await db.insert(extensions).values({ id: crossTypeId, type: 'plugin', name: DB_SKILL_NAME });
  const [crossTypeEntry] = await db.select().from(extensions).where(eq(extensions.id, crossTypeId));
  check(
    `约束-跨 type 同名合法（(plugin, ${DB_SKILL_NAME}) 写入成功）`,
    crossTypeEntry?.type === 'plugin' && crossTypeEntry?.name === DB_SKILL_NAME,
  );

  // 同 (extensionId, version) 重插不同内容行 → 唯一索引拒绝（提交端 409 分支的 DB 判定基础）
  await expectRejected(
    '约束-同 (extensionId,version) 重插不同内容被拒（extension_versions_extension_version_uq）',
    () =>
      db.insert(extensionVersions).values({
        id: uuidv7(),
        extensionId: skillEntryId,
        version: '1',
        sha256: 'cd'.repeat(32), // 同版本不同内容（sha256 不同 → 提交端 409 分支）
        bundlePath: `extensions/test-${SUFFIX}-v2.tar`,
        bundleSize: 456,
        origin: 'original',
        submittedBy: SUBMITTER_ID,
      }),
  );

  // origin='upstream' 且 upstreamRepo 缺省 → CHECK 拒绝（original 无 repo 合法已由上行合法写入证明）
  await expectRejected(
    '约束-upstream 无 upstreamRepo 被 CHECK 拒绝（extension_versions_origin_repo_check）',
    () =>
      db.insert(extensionVersions).values({
        id: uuidv7(),
        extensionId: skillEntryId,
        version: '2',
        sha256: FAKE_SHA,
        bundlePath: `extensions/test-${SUFFIX}.tar`,
        bundleSize: 123,
        origin: 'upstream',
        submittedBy: SUBMITTER_ID,
      }),
  );

  // submittedBy 缺省 → NOT NULL 拒绝。TS 层 notNull 无默认 → drizzle Insert 类型必填，
  // 运行时省略须类型断言绕过（INSERT 语句不含该列，触发 DB 端 NOT NULL）
  const noSubmitterRow = {
    id: uuidv7(),
    extensionId: skillEntryId,
    version: '3',
    sha256: FAKE_SHA,
    bundlePath: `extensions/test-${SUFFIX}.tar`,
    bundleSize: 123,
    origin: 'original',
  } as typeof extensionVersions.$inferInsert;
  await expectRejected('约束-缺 submittedBy 被 NOT NULL 拒绝（实名归因不可缺省）', () =>
    db.insert(extensionVersions).values(noSubmitterRow),
  );

  // extensionId 悬空（任意不存在条目）→ FK 拒绝（版本链必须挂在真实条目上）
  await expectRejected('约束-extensionId 悬空被 FK 拒绝（版本链必须挂真实条目）', () =>
    db.insert(extensionVersions).values({
      id: uuidv7(),
      extensionId: uuidv7(),
      version: '4',
      sha256: FAKE_SHA,
      bundlePath: `extensions/test-${SUFFIX}.tar`,
      bundleSize: 123,
      origin: 'original',
      submittedBy: SUBMITTER_ID,
    }),
  );

  // 合法插件形态行（upstream 全元数据 + jsonb siblingPackages 往返）
  const pluginEntryId = uuidv7();
  await db.insert(extensions).values({ id: pluginEntryId, type: 'plugin', name: DB_PLUGIN_NAME });
  const pluginVersionId = uuidv7();
  await db.insert(extensionVersions).values({
    id: pluginVersionId,
    extensionId: pluginEntryId,
    version: '0.1.0',
    sha256: FAKE_SHA,
    bundlePath: `extensions/test-${SUFFIX}.tar`,
    bundleSize: 123,
    origin: 'upstream',
    upstreamRepo: 'https://example.com/repo',
    upstreamVersion: '0.1.0',
    license: 'MIT',
    siblingPackages: ['pkg-a', '@scope/pkg-b'],
    submittedBy: SUBMITTER_ID,
  });
  const [pluginVersion] = await db
    .select()
    .from(extensionVersions)
    .where(eq(extensionVersions.id, pluginVersionId));
  check(
    '约束-合法插件形态行全链写入（jsonb siblingPackages 往返 + 全部元数据一致）',
    pluginVersion?.origin === 'upstream' &&
      pluginVersion?.upstreamRepo === 'https://example.com/repo' &&
      pluginVersion?.upstreamVersion === '0.1.0' &&
      pluginVersion?.license === 'MIT' &&
      pluginVersion?.status === 'draft' &&
      JSON.stringify(pluginVersion?.siblingPackages) ===
        JSON.stringify(['pkg-a', '@scope/pkg-b']) &&
      pluginVersion?.submittedBy === SUBMITTER_ID,
  );

  // ── B. 准备：admin 登录 / 测试普通账号 ──
  const adminToken = await login(adminUsername, adminPassword);
  const auth = { authorization: `Bearer ${adminToken}` };

  const mkAccount = await app.inject({
    method: 'POST',
    url: '/api/admin/accounts',
    headers: auth,
    payload: { username: USER, password: USER_PASSWORD }, // 不带 displayName：admin 详情视图回落断言依赖
  });
  if (mkAccount.statusCode !== 200 && mkAccount.statusCode !== 409) {
    throw new Error(`建测试账号失败 ${USER}：${mkAccount.body}`);
  }
  const userToken = await login(USER, USER_PASSWORD);

  // admin 凭据行快照（须先于脚本内任何 admin 铸造动作）
  const adminAcct = (
    await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(eq(accounts.username, adminUsername))
      .limit(1)
  )[0]!;
  adminId = adminAcct.id;
  for (const c of await db
    .select({ id: submitCredentials.id })
    .from(submitCredentials)
    .where(eq(submitCredentials.accountId, adminId))) {
    prevAdminCredIds.add(c.id);
  }

  // ── C. 凭据链：开放铸造 + 与 preset 域 scope 隔离 ──
  // 普通用户铸造 extension:submit（开放铸造——插件市场基线全员可提交，无门禁）
  const userMint = await app.inject({
    method: 'POST',
    url: '/api/extensions/submit-credentials',
    headers: { authorization: `Bearer ${userToken}` },
  });
  const mintBody = (userMint.json() ?? {}) as { token?: unknown; expiresAt?: unknown };
  check(
    '凭据-普通用户铸造 extension:submit 成功（开放铸造返回 token + expiresAt）',
    userMint.statusCode === 200 &&
      typeof mintBody.token === 'string' &&
      typeof mintBody.expiresAt === 'string',
  );
  const extSubmitToken = typeof mintBody.token === 'string' ? mintBody.token : '';

  // 对照：同用户铸造 preset:submit → 403（preset 白名单门禁零回归；本用例不写任何 preset 数据）
  const presetMint = await app.inject({
    method: 'POST',
    url: '/api/presets/submit-credentials',
    headers: { authorization: `Bearer ${userToken}` },
  });
  check(
    '凭据-同用户铸造 preset:submit 被拒（403 no_submit_grant，preset 门禁零回归）',
    presetMint.statusCode === 403 && presetMint.json().error === 'no_submit_grant',
  );

  // scope 隔离方向一：extension 凭据打不进 preset 上传通道（认证先于 body 消费，空表单体即可）
  const crossToPreset = await app.inject({
    method: 'POST',
    url: '/api/presets/verifym1c-preset-probe/versions',
    headers: {
      'content-type': `multipart/form-data; boundary=${BOUNDARY}`,
      authorization: `Bearer ${extSubmitToken}`,
    },
    payload: multipartForm({}, null),
  });
  check(
    '凭据-extension token 调 preset 上传通道被拒（401 scope 隔离）',
    crossToPreset.statusCode === 401,
  );

  // scope 隔离方向二：preset 凭据打不进 extension 提交通道（admin 铸造；探测名防状态污染）
  const adminPresetMint = await app.inject({
    method: 'POST',
    url: '/api/presets/submit-credentials',
    headers: auth,
  });
  if (adminPresetMint.statusCode !== 200) {
    throw new Error('admin 铸造 preset:submit 凭据失败（scope 隔离对照前置）');
  }
  const adminPresetToken = adminPresetMint.json().token as string;
  const pluginA = packPluginSource(buildPluginDir(PLUGIN_A, 'content-a'));
  const crossToExtension = await postSubmit(
    adminPresetToken,
    { type: 'plugin', name: 'verifym1c-scope-probe', version: '1.0.0', origin: 'original' },
    pluginA.tarBuffer,
  );
  check(
    '凭据-preset token 调 extension 提交通道被拒（401 scope 隔离）',
    crossToExtension.status === 401,
  );

  // 无凭据提交 → 401
  const noAuth = await postSubmit(
    null,
    { type: 'plugin', name: 'verifym1c-scope-probe', version: '1.0.0', origin: 'original' },
    pluginA.tarBuffer,
  );
  check('凭据-无凭据提交被拒（401）', noAuth.status === 401);

  // ── D. 插件三分支 + upstream 元数据往返（夹具经真实打包器生成）──
  // 首提 → 新登记 draft
  const first = await postSubmit(
    extSubmitToken,
    {
      type: 'plugin',
      name: PLUGIN_A,
      version: '1.0.0',
      origin: 'original',
      displayName: '验收插件A',
      description: 'verify 插件三分支用例',
    },
    pluginA.tarBuffer,
  );
  check(
    '插件-首提登记成功（draft、idempotent=false）',
    first.status === 200 && first.body.status === 'draft' && first.body.idempotent === false,
  );
  const pluginAId = first.body.id as string | undefined;

  // 同内容重提 → 幂等放行（sha256/size 与首提一致）
  const idem = await postSubmit(
    extSubmitToken,
    { type: 'plugin', name: PLUGIN_A, version: '1.0.0', origin: 'original' },
    pluginA.tarBuffer,
  );
  check(
    '插件-同内容重提幂等放行（idempotent=true、指纹与首提一致）',
    idem.status === 200 &&
      idem.body.idempotent === true &&
      idem.body.sha256 === first.body.sha256 &&
      idem.body.size === first.body.size,
  );

  // 改内容同版本重提 → 409
  const pluginAChanged = packPluginSource(buildPluginDir(PLUGIN_A, 'content-b'));
  const conflict = await postSubmit(
    extSubmitToken,
    { type: 'plugin', name: PLUGIN_A, version: '1.0.0', origin: 'original' },
    pluginAChanged.tarBuffer,
  );
  check(
    '插件-同版本异内容重提被拒（409 version_conflict）',
    conflict.status === 409 && conflict.body.error === 'version_conflict',
  );

  // 409 后既有版本完好：DB 版本行 bundlePath 所指文件的 sha256 === 登记值
  let conflictIntact = false;
  if (pluginAId) {
    const priorRows = await db
      .select()
      .from(extensionVersions)
      .where(
        and(eq(extensionVersions.extensionId, pluginAId), eq(extensionVersions.version, '1.0.0')),
      )
      .limit(1);
    const prior = priorRows[0];
    if (prior && existsSync(extensionBundleAbsPath(prior.bundlePath))) {
      conflictIntact =
        createHash('sha256')
          .update(readFileSync(extensionBundleAbsPath(prior.bundlePath)))
          .digest('hex') === prior.sha256;
    }
  }
  check('插件-409 后既有版本 bundle 完好（落盘文件 sha256 与登记值一致）', conflictIntact);

  // upstream 插件：关联包真实入包（node_modules 布局）+ 全套元数据提交
  const pluginUp = packPluginSource(buildPluginDir(PLUGIN_UP, 'upstream'), [
    buildSiblingDir(SIBLING_PKG),
  ]);
  const upstream = await postSubmit(
    extSubmitToken,
    {
      type: 'plugin',
      name: PLUGIN_UP,
      version: '1.0.0',
      origin: 'upstream',
      upstreamRepo: 'https://example.com/verifym1c-repo',
      upstreamVersion: '0.9.0',
      license: 'MIT',
      siblingPackages: JSON.stringify([SIBLING_PKG]),
    },
    pluginUp.tarBuffer,
  );
  check(
    '插件-upstream 提交登记成功（draft）',
    upstream.status === 200 && upstream.body.status === 'draft',
  );
  const pluginUpId = upstream.body.id as string | undefined;

  // upstream 元数据 admin 详情视图读回往返（draft 版本对 admin 可见）
  const upDetail = await app.inject({
    method: 'GET',
    url: `/api/extensions/${pluginUpId}`,
    headers: auth,
  });
  let upVersion: DetailVersion | undefined;
  if (upDetail.statusCode === 200) {
    try {
      upVersion = ((upDetail.json() as DetailBody).versions ?? []).find(
        (v) => v.version === '1.0.0',
      );
    } catch {
      // 解析失败保持 undefined（下方断言 FAIL）
    }
  }
  check(
    '插件-upstream 元数据 admin 详情往返一致（repo/上游版本/license/siblingPackages 数组）',
    upDetail.statusCode === 200 &&
      upVersion !== undefined &&
      upVersion.origin === 'upstream' &&
      upVersion.upstreamRepo === 'https://example.com/verifym1c-repo' &&
      upVersion.upstreamVersion === '0.9.0' &&
      upVersion.license === 'MIT' &&
      JSON.stringify(upVersion.siblingPackages) === JSON.stringify([SIBLING_PKG]),
  );

  // ── E. 技能自增序号（提交即发布；幂等仅比对最新版）──
  // 首提携带展示信息，幂等重提携带改写值——条目级展示信息（displayName/description）随每次成功
  // 提交刷新（含幂等放行路径：展示信息与版本内容独立演化）
  const skillContentA = packSkillDir(buildSkillDir(SKILL_A, 'skill-content-a'));
  const e1 = await postSubmit(
    extSubmitToken,
    {
      type: 'skill',
      name: SKILL_A,
      origin: 'original',
      displayName: '验收-技能A',
      description: 'verify 展示描述 v1',
    },
    skillContentA.tarBuffer,
  );
  check(
    '技能-首提自增序号 1 且提交即发布',
    e1.status === 200 &&
      e1.body.version === '1' &&
      e1.body.status === 'published' &&
      e1.body.idempotent === false,
  );
  const skillId = e1.body.id as string | undefined;

  const e2 = await postSubmit(
    extSubmitToken,
    {
      type: 'skill',
      name: SKILL_A,
      origin: 'original',
      displayName: '验收-技能A-改',
      description: 'verify 展示描述 v2',
    },
    skillContentA.tarBuffer,
  );
  check(
    '技能-同内容重提幂等放行（序号仍为 1）',
    e2.status === 200 && e2.body.version === '1' && e2.body.idempotent === true,
  );

  const skillContentB = packSkillDir(buildSkillDir(SKILL_A, 'skill-content-b'));
  const e3 = await postSubmit(
    extSubmitToken,
    { type: 'skill', name: SKILL_A, origin: 'original' },
    skillContentB.tarBuffer,
  );
  check(
    '技能-新内容推进序号 2（提交即发布）',
    e3.status === 200 && e3.body.version === '2' && e3.body.status === 'published',
  );

  const e4 = await postSubmit(
    extSubmitToken,
    { type: 'skill', name: SKILL_A, origin: 'original' },
    skillContentA.tarBuffer,
  );
  check(
    '技能-历史内容重现开新版本（序号 3——幂等仅比对最新版）',
    e4.status === 200 && e4.body.version === '3' && e4.body.idempotent === false,
  );

  // ── F. 目录 / 详情 / 下载 ──
  // 目录（匿名）：published 条目可见（latest + downloadUrl），draft-only 条目不出现，无提交者归因字段
  const catalogRes = await app.inject({ method: 'GET', url: '/api/extensions' });
  let catalogEntries: CatalogEntry[] = [];
  if (catalogRes.statusCode === 200) {
    try {
      catalogEntries = (catalogRes.json() as { extensions: CatalogEntry[] }).extensions;
    } catch {
      // 解析失败保持空（下方断言 FAIL）
    }
  }
  const catalogSkill = catalogEntries.find((e) => e.name === SKILL_A);
  check(
    '目录-匿名可列技能条目（latest=序号 3 + downloadUrl）',
    catalogRes.statusCode === 200 &&
      catalogSkill !== undefined &&
      catalogSkill.latest.version === '3' &&
      typeof catalogSkill.latest.downloadUrl === 'string' &&
      catalogSkill.latest.downloadUrl.length > 0,
  );
  check(
    '目录-条目展示信息随提交刷新（幂等放行路径亦刷新：displayName/description 为重提时改写值）',
    catalogSkill !== undefined &&
      catalogSkill.displayName === '验收-技能A-改' &&
      catalogSkill.description === 'verify 展示描述 v2',
  );
  check(
    '目录-draft-only 插件条目不出现（可见性=存在 published 版本）',
    !catalogEntries.some((e) => e.name === PLUGIN_A || e.name === PLUGIN_UP),
  );
  check(
    '目录-响应条目无 submittedBy 字段（匿名面不泄露归因）',
    catalogEntries.every((e) => !('submittedBy' in e)),
  );

  // 详情：draft-only 插件匿名 404（不泄露登记细节）
  const pluginAnon = await app.inject({ method: 'GET', url: `/api/extensions/${pluginAId}` });
  check('详情-draft-only 插件匿名 404', pluginAnon.statusCode === 404);

  // 详情：技能匿名版本链仅 published 且无 submittedBy 字段
  const skillAnon = await app.inject({ method: 'GET', url: `/api/extensions/${skillId}` });
  let skillAnonVersions: DetailVersion[] = [];
  if (skillAnon.statusCode === 200) {
    try {
      skillAnonVersions = (skillAnon.json() as DetailBody).versions;
    } catch {
      // 解析失败保持空（下方断言 FAIL）
    }
  }
  check(
    '详情-技能匿名版本链仅 published 且无 submittedBy 字段',
    skillAnon.statusCode === 200 &&
      skillAnonVersions.length === 3 &&
      skillAnonVersions.every((v) => v.status === 'published') &&
      skillAnonVersions.every((v) => !('submittedBy' in v)),
  );

  // 详情：admin 全链 + 每版本实名归因（displayName 回落 username——测试账号未设 displayName）
  const skillAdmin = await app.inject({
    method: 'GET',
    url: `/api/extensions/${skillId}`,
    headers: auth,
  });
  let skillAdminVersions: DetailVersion[] = [];
  if (skillAdmin.statusCode === 200) {
    try {
      skillAdminVersions = (skillAdmin.json() as DetailBody).versions;
    } catch {
      // 解析失败保持空（下方断言 FAIL）
    }
  }
  const userRow = (
    await db.select({ id: accounts.id }).from(accounts).where(eq(accounts.username, USER)).limit(1)
  )[0];
  check(
    '详情-admin 技能全链 + 每版本实名归因（displayName 回落 username）',
    skillAdmin.statusCode === 200 &&
      skillAdminVersions.length === 3 &&
      skillAdminVersions.every(
        (v) => v.submittedBy?.id === userRow?.id && v.submittedBy?.displayName === USER,
      ),
  );

  // 详情：admin 插件 draft 版本可见 + 归因为测试用户
  const pluginAdmin = await app.inject({
    method: 'GET',
    url: `/api/extensions/${pluginAId}`,
    headers: auth,
  });
  let pluginAdminVersions: DetailVersion[] = [];
  if (pluginAdmin.statusCode === 200) {
    try {
      pluginAdminVersions = (pluginAdmin.json() as DetailBody).versions;
    } catch {
      // 解析失败保持空（下方断言 FAIL）
    }
  }
  check(
    '详情-admin 插件 draft 版本可见 + 归因为测试用户',
    pluginAdmin.statusCode === 200 &&
      pluginAdminVersions.length === 1 &&
      pluginAdminVersions[0]?.status === 'draft' &&
      pluginAdminVersions[0]?.submittedBy?.id === userRow?.id,
  );
  check(
    '详情-downloadUrl 仅 published 版本非 null（技能全链非空、插件 draft 为 null）',
    skillAdminVersions.length === 3 &&
      skillAdminVersions.every((v) => typeof v.downloadUrl === 'string') &&
      pluginAdminVersions.length === 1 &&
      pluginAdminVersions[0]?.downloadUrl === null,
  );

  // 下载（匿名）：published 版本 200、content-length 正确、字节指纹与目录 latest 一致
  const dl = await app.inject({
    method: 'GET',
    url: `/api/extensions/${skillId}/versions/3/download`,
  });
  const dlSha =
    dl.statusCode === 200 ? createHash('sha256').update(dl.rawPayload).digest('hex') : '';
  check(
    '下载-技能 v3 匿名 200（content-length 正确、字节指纹与目录 latest 一致）',
    dl.statusCode === 200 &&
      Number(dl.headers['content-length']) === catalogSkill?.latest.size &&
      dlSha === catalogSkill?.latest.sha256,
  );
  const dlDraft = await app.inject({
    method: 'GET',
    url: `/api/extensions/${pluginAId}/versions/1.0.0/download`,
  });
  check('下载-插件 draft 版本 404（未发布不分发）', dlDraft.statusCode === 404);
  const dlMissing = await app.inject({
    method: 'GET',
    url: `/api/extensions/${skillId}/versions/99/download`,
  });
  check('下载-不存在版本 404', dlMissing.statusCode === 404);
  const dlBadId = await app.inject({
    method: 'GET',
    url: '/api/extensions/not-a-uuid/versions/1/download',
  });
  check('下载-非法 id 形态 400（参数白名单先于一切查找）', dlBadId.statusCode === 400);

  // ── G. 契约校验拒绝矩阵（形态先于语义，逐字段短路；每项一次 inject 断言状态码）──
  const g1 = await postSubmit(
    extSubmitToken,
    { type: 'app', name: 'verifym1c-reject-plugin', version: '1.0.0', origin: 'original' },
    pluginA.tarBuffer,
  );
  check('拒绝-type 非 plugin/skill → 400', g1.status === 400);
  const g2 = await postSubmit(
    extSubmitToken,
    { type: 'plugin', name: 'verifym1c-reject-plugin', origin: 'original' },
    pluginA.tarBuffer,
  );
  check('拒绝-plugin 缺 version → 400', g2.status === 400);
  const g3 = await postSubmit(
    extSubmitToken,
    { type: 'skill', name: 'verifym1c-reject-skill', version: '1.0.0', origin: 'original' },
    pluginA.tarBuffer,
  );
  check('拒绝-skill 带 version → 400', g3.status === 400);
  const g4 = await postSubmit(
    extSubmitToken,
    {
      type: 'skill',
      name: 'verifym1c-reject-skill',
      origin: 'original',
      siblingPackages: JSON.stringify([SIBLING_PKG]),
    },
    pluginA.tarBuffer,
  );
  check('拒绝-skill 带 siblingPackages → 400', g4.status === 400);
  const g5 = await postSubmit(
    extSubmitToken,
    { type: 'plugin', name: 'verifym1c-reject-plugin', version: '1.0.0', origin: 'upstream' },
    pluginA.tarBuffer,
  );
  check('拒绝-origin=upstream 缺 upstreamRepo → 400', g5.status === 400);
  // 超 64 MiB 上限（内存构造，不落临时文件）：multipart 接收层上限更宽，穿透到路由层 413 判定
  const oversize = Buffer.alloc(MAX_EXTENSION_BYTES + 1, 7);
  const g6 = await postSubmit(
    extSubmitToken,
    { type: 'plugin', name: 'verifym1c-reject-plugin', version: '1.0.0', origin: 'original' },
    oversize,
  );
  check('拒绝-bundle 超 MAX_EXTENSION_BYTES 上限 → 413', g6.status === 413);

  // ── H. 插件 wire-format 契约（插件侧提交域函数构造真实提交 → 服务端契约一致）──
  // 服务端对未知 multipart value 字段静默忽略（前向兼容决策）——插件字段名笔误不会报错而是
  // 静默丢值，只有这种契约级提交才能暴露（单测两侧各自为真，互不感知对方字段名）。全程走
  // 插件侧真实导出：候选列举 → 目录解析 → vendored 打包 → 字段装配 → multipart 拼装 →
  // 注入真实提交端点闭环；夹具为多文件技能目录（SKILL.md + references 支撑文件）。
  marketFixtureRoot = mkdtempSync(join(tmpdir(), 'ent-ext-market-'));
  const marketSkillDir = join(marketFixtureRoot, 'skills', MARKET_SKILL);
  mkdirSync(join(marketSkillDir, 'references'), { recursive: true });
  writeFileSync(
    join(marketSkillDir, 'SKILL.md'),
    `---\nname: ${MARKET_SKILL}\ndescription: ${MARKET_SKILL_DESC}\n---\n\n# ${MARKET_SKILL}\n\n` +
      '插件提交事务验收正文第一行。\n插件提交事务验收正文第二行。\n',
    'utf8',
  );
  writeFileSync(
    join(marketSkillDir, 'references', 'note.md'),
    '# 支撑文件\n\n使夹具为多文件技能目录。\n',
    'utf8',
  );

  // 候选列举 + 目录解析（插件对本机技能目录的真实发现与取值路径；dshHome = 夹具根）
  const marketCandidates: Array<{ name: string; description: string }> =
    market.listSkillCandidates(marketFixtureRoot);
  const marketCand = marketCandidates.find((c) => c.name === MARKET_SKILL);
  const marketResolved = market.resolveSkillDir(marketFixtureRoot, MARKET_SKILL);
  check(
    '插件契约-候选列举与目录解析命中夹具技能（name/description 取自 frontmatter）',
    marketCand !== undefined &&
      marketCand.description === MARKET_SKILL_DESC &&
      marketResolved.ok === true &&
      marketResolved.frontmatter?.name === MARKET_SKILL &&
      marketResolved.frontmatter?.description === MARKET_SKILL_DESC,
  );

  // 插件侧装配链：vendored 打包器打真实目录 → 字段装配（meta 仅 origin——展示信息走省略
  // 语义，description 回落 frontmatter 值）→ multipart 拼装；产物即插件将发出的原始字节
  const marketPacked = marketPack.packSkillDir(marketSkillDir);
  const marketFields = market.assembleSkillSubmitFields({
    packed: marketPacked,
    frontmatter: { name: MARKET_SKILL, description: MARKET_SKILL_DESC },
    meta: { origin: 'original' },
  });
  const marketBody = market.buildMultipart(
    marketFields,
    `${marketPacked.skillName}.tar`,
    marketPacked.tarBuffer,
  );
  check(
    '插件契约-装配字段不含 version/siblingPackages（技能自增序号与无关联包：客户端永不携带）',
    !('version' in marketFields) && !('siblingPackages' in marketFields),
  );
  check(
    '插件契约-装配字段形态（type/name/origin + description 回落 frontmatter 值）',
    marketFields.type === 'skill' &&
      marketFields.name === MARKET_SKILL &&
      marketFields.origin === 'original' &&
      marketFields.description === MARKET_SKILL_DESC,
  );

  // 提交：插件拼装的原始 body 直接注入真实端点（Buffer payload——字符串化会破坏二进制）
  const m1 = await app.inject({
    method: 'POST',
    url: '/api/extensions/submit',
    headers: { authorization: `Bearer ${extSubmitToken}`, 'content-type': marketBody.contentType },
    payload: marketBody.body,
  });
  let m1Body: Record<string, unknown> = {};
  try {
    m1Body = m1.json() as Record<string, unknown>;
  } catch {
    // 非 JSON 体保持空（下方断言 FAIL）
  }
  check(
    '插件契约-首提登记成功（提交即发布、序号 1、指纹与体积同插件打包一致、idempotent=false）',
    m1.statusCode === 200 &&
      m1Body.status === 'published' &&
      m1Body.version === '1' &&
      m1Body.sha256 === marketPacked.sha256 &&
      m1Body.size === marketPacked.tarBuffer.length &&
      m1Body.idempotent === false,
  );

  // 目录字段往返（字段漂移捕获）：插件发送的 description 读回一致；插件未发送的 displayName
  // 不覆盖（省略语义）——字段名笔误在此表现为值缺失而非报错，正是本段要暴露的契约风险
  const marketCatalog = await app.inject({ method: 'GET', url: '/api/extensions' });
  let marketEntries: CatalogEntry[] = [];
  if (marketCatalog.statusCode === 200) {
    try {
      marketEntries = (marketCatalog.json() as { extensions: CatalogEntry[] }).extensions;
    } catch {
      // 解析失败保持空（下方断言 FAIL）
    }
  }
  const marketEntry = marketEntries.find((e) => e.name === MARKET_SKILL);
  check(
    '插件契约-目录条目字段往返（description=frontmatter 值、displayName 省略即不覆盖）',
    marketCatalog.statusCode === 200 &&
      marketEntry !== undefined &&
      marketEntry.description === MARKET_SKILL_DESC &&
      marketEntry.displayName == null,
  );
  check(
    '插件契约-目录 latest 与插件打包指纹一致（version=1、sha256 一致）',
    marketEntry !== undefined &&
      marketEntry.latest.version === '1' &&
      marketEntry.latest.sha256 === marketPacked.sha256,
  );

  // 下载回环：目录 latest.downloadUrl 取回的字节流指纹 = 插件打包指纹（安装消费侧同一字节）
  let marketDlOk = false;
  if (marketEntry !== undefined) {
    const marketDl = await app.inject({ method: 'GET', url: marketEntry.latest.downloadUrl });
    marketDlOk =
      marketDl.statusCode === 200 &&
      createHash('sha256').update(marketDl.rawPayload).digest('hex') === marketPacked.sha256;
  }
  check('插件契约-下载字节指纹与插件打包一致（走目录 downloadUrl，匿名 200）', marketDlOk);

  // 幂等重发：同一 body + contentType 原样重放（插件重试场景——服务端按最新版指纹判幂等）
  const m2 = await app.inject({
    method: 'POST',
    url: '/api/extensions/submit',
    headers: { authorization: `Bearer ${extSubmitToken}`, 'content-type': marketBody.contentType },
    payload: marketBody.body,
  });
  let m2Body: Record<string, unknown> = {};
  try {
    m2Body = m2.json() as Record<string, unknown>;
  } catch {
    // 非 JSON 体保持空（下方断言 FAIL）
  }
  check(
    '插件契约-同 body 幂等重发放行（idempotent=true、序号仍为 1）',
    m2.statusCode === 200 && m2Body.idempotent === true && m2Body.version === '1',
  );

  // ── I. 插件侧插件分支契约（桌面 node_modules 发现 → 家族打包 → 元数据装配 → 真实提交 → draft 语义）──
  // 与上一段对照：上面证明技能 wire-format，本段证明插件分支 wire-format——插件包候选/判型走
  // 桌面 node_modules 发现面（企业 home 形态模拟：主包 + 有/无契约关联包 + 通用依赖 + 官方域 +
  // 企业域包），家族前缀采集，dshhub 元数据自动采集链，upstream 字段装配；提交后 draft 不外泄
  // （匿名目录缺席）+ admin 详情元数据往返 + 同 body 幂等 + 异 body 同版本 409 + 原 bundle 完好。
  marketPluginFixtureRoot = mkdtempSync(join(tmpdir(), 'ent-ext-mkt-plugin-'));
  const pluginSiblingContract = `${MARKET_PLUGIN_MAIN}-strategy`; // 有契约关联包（随主包入 tar）
  const pluginSiblingLoose = `${MARKET_PLUGIN_MAIN}-provider`; // 无契约关联包（仍属家族，随主包入 tar）
  const desktopRoot = join(marketPluginFixtureRoot, 'profiles', 'desktop', 'node_modules');
  // 夹具写入器：向桌面 node_modules 落一个包目录（contract=true 即含 dsh.bundle.patch 声明与
  // 包根 cordis.patch.yml；dshhub 为插件市场元数据声明——主包携带，验证自动采集链）
  const writeDesktopPackage = (
    relName: string,
    fields: Record<string, unknown>,
    contract: boolean,
  ): string => {
    const pkgDir = join(desktopRoot, ...relName.split('/'));
    mkdirSync(pkgDir, { recursive: true });
    const pkg: Record<string, unknown> = { name: relName, version: '1.0.0', ...fields };
    if (contract) {
      pkg.dsh = { bundle: { patch: './cordis.patch.yml' } };
      writeFileSync(join(pkgDir, 'cordis.patch.yml'), '- insert: []\n', 'utf8');
    }
    writeFileSync(join(pkgDir, 'package.json'), JSON.stringify(pkg, null, 2), 'utf8');
    writeFileSync(join(pkgDir, 'index.js'), 'module.exports = 1;\n', 'utf8');
    return pkgDir;
  };
  const pluginMainDir = writeDesktopPackage(
    MARKET_PLUGIN_MAIN,
    {
      version: '2.1.0',
      license: 'MIT',
      description: '包描述（应被 dshhub.summary 覆盖）',
      dshhub: { displayName: '验收插件I', summary: 'dshhub 市场摘要' },
    },
    true,
  );
  const pluginSiblingDirs = [
    writeDesktopPackage(pluginSiblingLoose, { description: '无契约关联包' }, false),
    writeDesktopPackage(pluginSiblingContract, { description: '有契约关联包' }, true),
    writeDesktopPackage('yaml', { description: 'YAML parser' }, false), // 依赖库：非市场对象
    writeDesktopPackage('@deepseek-ai/cosmokit', {}, true), // 官方域：非市场对象
    writeDesktopPackage('@local/extension-market', {}, true), // 企业内部管理域：非市场对象
  ];

  // 候选列举：三过滤 + 家族排除后仅主包；description 取 dshhub.summary（优先于包描述）
  const pluginCandidates: Array<{ name: string; version: string; description: string }> =
    market.listPluginCandidates(marketPluginFixtureRoot);
  const pluginCandidate = pluginCandidates[0];
  check(
    '插件分支-候选仅合格独立主包（家族/依赖库/官方域/企业域过滤，描述取 dshhub.summary）',
    pluginCandidates.length === 1 &&
      pluginCandidate?.name === MARKET_PLUGIN_MAIN &&
      pluginCandidate?.version === '2.1.0' &&
      pluginCandidate?.description === 'dshhub 市场摘要',
  );

  // 判型解析：主包命中 + 家族前缀采集（含无契约关联包，按名排序；通用/官方库不入家族）
  const pluginResolved = market.resolvePluginTarget(marketPluginFixtureRoot, MARKET_PLUGIN_MAIN);
  check(
    '插件分支-判型命中主包（siblings 前缀采集含无契约关联包、排除通用与官方库）',
    pluginResolved?.ok === true &&
      pluginResolved.pkg?.name === MARKET_PLUGIN_MAIN &&
      pluginResolved.pkg?.version === '2.1.0' &&
      Array.isArray(pluginResolved.siblings) &&
      pluginResolved.siblings.map((s: { name: string }) => s.name).join(',') ===
        `${pluginSiblingLoose},${pluginSiblingContract}`,
  );

  // 插件侧装配链：vendored 打包器家族打包 → 字段装配（origin=upstream；展示信息走 dshhub 自动
  // 采集链）→ multipart 拼装——产物即插件将发出的原始字节
  const pluginPacked = marketPack.packPluginSource(
    pluginResolved.mainDir,
    pluginResolved.siblings.map((s: { dir: string }) => s.dir),
  );
  check(
    '插件分支-vendored 家族打包（mainName/mainVersion 取主包声明）',
    pluginPacked.mainName === MARKET_PLUGIN_MAIN && pluginPacked.mainVersion === '2.1.0',
  );
  const pluginFields = market.assemblePluginSubmitFields({
    packed: pluginPacked,
    siblings: pluginResolved.siblings,
    pkg: pluginResolved.pkg,
    meta: { origin: 'upstream', upstreamRepo: 'https://example.com/verifym1e-repo' },
  });
  check(
    '插件分支-字段装配（upstream 必带 repo；displayName/描述/license 走 dshhub 自动链；upstreamVersion 不自动填充）',
    pluginFields.type === 'plugin' &&
      pluginFields.name === MARKET_PLUGIN_MAIN &&
      pluginFields.version === '2.1.0' &&
      pluginFields.origin === 'upstream' &&
      pluginFields.upstreamRepo === 'https://example.com/verifym1e-repo' &&
      pluginFields.siblingPackages ===
        JSON.stringify([pluginSiblingLoose, pluginSiblingContract]) &&
      pluginFields.displayName === '验收插件I' &&
      pluginFields.description === 'dshhub 市场摘要' &&
      pluginFields.license === 'MIT' &&
      pluginFields.upstreamVersion === undefined,
  );

  // 提交：插件拼装的原始 body 直接注入真实端点（Buffer payload——字符串化会破坏二进制）
  const pluginBody = market.buildMultipart(
    pluginFields,
    `${pluginPacked.mainName}.tar`,
    pluginPacked.tarBuffer,
  );
  const p1 = await app.inject({
    method: 'POST',
    url: '/api/extensions/submit',
    headers: { authorization: `Bearer ${extSubmitToken}`, 'content-type': pluginBody.contentType },
    payload: pluginBody.body,
  });
  let p1Body: Record<string, unknown> = {};
  try {
    p1Body = p1.json() as Record<string, unknown>;
  } catch {
    // 非 JSON 体保持空（下方断言 FAIL）
  }
  check(
    '插件分支-首提登记 draft（指纹与体积同插件打包一致、idempotent=false）',
    p1.statusCode === 200 &&
      p1Body.status === 'draft' &&
      p1Body.idempotent === false &&
      p1Body.sha256 === pluginPacked.sha256 &&
      p1Body.size === pluginPacked.tarBuffer.length,
  );
  const pluginIId = p1Body.id as string | undefined;

  // draft 语义：匿名目录不出现（可见性=存在 published 版本；审核发布后才全员可见）
  const pluginCatalog = await app.inject({ method: 'GET', url: '/api/extensions' });
  let pluginCatalogEntries: CatalogEntry[] = [];
  if (pluginCatalog.statusCode === 200) {
    try {
      pluginCatalogEntries = (pluginCatalog.json() as { extensions: CatalogEntry[] }).extensions;
    } catch {
      // 解析失败保持空（下方断言 FAIL）
    }
  }
  check(
    '插件分支-draft 条目不进匿名目录（管理员审核发布后才全员可见）',
    pluginCatalog.statusCode === 200 &&
      !pluginCatalogEntries.some((e) => e.name === MARKET_PLUGIN_MAIN),
  );

  // admin 详情元数据往返（字段漂移捕获）：装配发送的 origin/upstreamRepo/license/siblingPackages
  // 读回一致；draft 版本无 downloadUrl；实名归因在位
  const pluginDetail = await app.inject({
    method: 'GET',
    url: `/api/extensions/${pluginIId}`,
    headers: auth,
  });
  let pluginDetailVersion: DetailVersion | undefined;
  if (pluginDetail.statusCode === 200) {
    try {
      pluginDetailVersion = ((pluginDetail.json() as DetailBody).versions ?? []).find(
        (v) => v.version === '2.1.0',
      );
    } catch {
      // 解析失败保持 undefined（下方断言 FAIL）
    }
  }
  check(
    '插件分支-admin 详情元数据往返（origin/repo/license/家族名单数组、draft 无 downloadUrl、实名归因）',
    pluginDetail.statusCode === 200 &&
      pluginDetailVersion !== undefined &&
      pluginDetailVersion.origin === 'upstream' &&
      pluginDetailVersion.upstreamRepo === 'https://example.com/verifym1e-repo' &&
      pluginDetailVersion.license === 'MIT' &&
      JSON.stringify(pluginDetailVersion.siblingPackages) ===
        JSON.stringify([pluginSiblingLoose, pluginSiblingContract]) &&
      pluginDetailVersion.downloadUrl === null &&
      pluginDetailVersion.submittedBy !== undefined,
  );

  // 同 body 幂等重发（插件重试场景——按 (条目, 版本) 指纹判幂等）
  const p2 = await app.inject({
    method: 'POST',
    url: '/api/extensions/submit',
    headers: { authorization: `Bearer ${extSubmitToken}`, 'content-type': pluginBody.contentType },
    payload: pluginBody.body,
  });
  let p2Body: Record<string, unknown> = {};
  try {
    p2Body = p2.json() as Record<string, unknown>;
  } catch {
    // 非 JSON 体保持空（下方断言 FAIL）
  }
  check(
    '插件分支-同 body 幂等重提（idempotent=true、版本仍 2.1.0）',
    p2.statusCode === 200 && p2Body.idempotent === true && p2Body.version === '2.1.0',
  );

  // 主包内容变更后同版本重提 → 409 version_conflict；随后原 body 重提仍幂等（既有 bundle 完好）
  writeFileSync(join(pluginMainDir, 'index.js'), 'module.exports = 2; // changed\n', 'utf8');
  const pluginPackedChanged = marketPack.packPluginSource(
    pluginMainDir,
    pluginSiblingDirs.slice(0, 2), // 同家族两关联包（与首次提交一致，差异仅主包内容）
  );
  const pluginBodyChanged = market.buildMultipart(
    pluginFields,
    `${pluginPacked.mainName}.tar`,
    pluginPackedChanged.tarBuffer,
  );
  const p3 = await app.inject({
    method: 'POST',
    url: '/api/extensions/submit',
    headers: {
      authorization: `Bearer ${extSubmitToken}`,
      'content-type': pluginBodyChanged.contentType,
    },
    payload: pluginBodyChanged.body,
  });
  let p3Body: Record<string, unknown> = {};
  try {
    p3Body = p3.json() as Record<string, unknown>;
  } catch {
    // 非 JSON 体保持空（下方断言 FAIL）
  }
  check(
    '插件分支-同版本异内容重提被拒（409 version_conflict）',
    p3.statusCode === 409 && p3Body.error === 'version_conflict',
  );
  const p4 = await app.inject({
    method: 'POST',
    url: '/api/extensions/submit',
    headers: { authorization: `Bearer ${extSubmitToken}`, 'content-type': pluginBody.contentType },
    payload: pluginBody.body,
  });
  let p4Body: Record<string, unknown> = {};
  try {
    p4Body = p4.json() as Record<string, unknown>;
  } catch {
    // 非 JSON 体保持空（下方断言 FAIL）
  }
  check(
    '插件分支-409 后原 body 重提仍幂等（既有版本 bundle 未被冲突提交覆盖）',
    p4.statusCode === 200 && p4Body.idempotent === true && p4Body.sha256 === pluginPacked.sha256,
  );

  // ── J. 治理流契约（admin publish / unpublish 版本状态机 + 插件机器底线闸门 + admin 审核信息面）──
  // 干净插件夹具携带全套 dshhub 市场元数据（状态机与审核信息面共用同一夹具）；红线夹具为目录直打
  // tar（含 .credentials.yaml——提交口不解析 tar 内容，publish 时点才被扫描拦截）；兼容闸门按企业
  // 桌面版本锚二分断言（锚同源直调真实 DB：非空断言 422 越界拒绝、为 null 断言放行且详情标注
  // satisfied null——两种环境形态均确定通过）；技能治理路径零机器检查。
  const govDshhub = {
    displayName: '验收治理插件',
    summary: '治理流契约验收插件摘要',
    categories: ['productivity'],
    surfaces: ['chat'],
    capabilities: ['tools'],
    compatibility: { node: '>=18', dsh: '>=0.0.0-0' },
    permissions: { network: ['https://api.example.com'] },
  };
  const govPacked = packPluginSource(buildGovernPluginDir(GOV_PLUGIN, govDshhub, 'govern'));
  const govSubmit = await postSubmit(
    extSubmitToken,
    { type: 'plugin', name: GOV_PLUGIN, version: '1.0.0', origin: 'original' },
    govPacked.tarBuffer,
  );
  const govId = govSubmit.body.id as string | undefined;
  check(
    '治理-干净插件提交登记 draft（指纹与体积同打包一致、idempotent=false）',
    govSubmit.status === 200 &&
      govSubmit.body.status === 'draft' &&
      govSubmit.body.idempotent === false &&
      govSubmit.body.sha256 === govPacked.sha256 &&
      govSubmit.body.size === govPacked.tarBuffer.length,
  );

  // draft → publish：机器底线通过转 published，首次发布响应无 idempotent 字段
  const govPub = await governAction('publish', govId, '1.0.0', auth);
  check(
    '治理-draft publish 转入 published（200、无 idempotent 字段、id/类型/名称/版本回显）',
    govPub.status === 200 &&
      govPub.body.status === 'published' &&
      !('idempotent' in govPub.body) &&
      govPub.body.id === govId &&
      govPub.body.type === 'plugin' &&
      govPub.body.name === GOV_PLUGIN &&
      govPub.body.version === '1.0.0',
  );

  // 发布后全员可见：匿名目录出现条目（latest 指向该版本），下载字节指纹与登记一致
  const govVisible = await catalogEntryByName(GOV_PLUGIN);
  check(
    '治理-发布后匿名目录出现条目（latest 指向该版本 + downloadUrl）',
    govVisible.ok &&
      govVisible.entry !== undefined &&
      govVisible.entry.latest.version === '1.0.0' &&
      govVisible.entry.latest.sha256 === govPacked.sha256 &&
      typeof govVisible.entry.latest.downloadUrl === 'string' &&
      govVisible.entry.latest.downloadUrl.length > 0,
  );
  let govDownloadOk = false;
  if (govVisible.entry !== undefined) {
    const govDownload = await app.inject({
      method: 'GET',
      url: govVisible.entry.latest.downloadUrl,
    });
    govDownloadOk =
      govDownload.statusCode === 200 &&
      createHash('sha256').update(govDownload.rawPayload).digest('hex') === govPacked.sha256;
  }
  check('治理-发布后匿名下载字节指纹与登记 sha256 一致', govDownloadOk);

  // 幂等重发 publish：已 published 不重跑机器检查，200 + idempotent:true
  const govPubIdem = await governAction('publish', govId, '1.0.0', auth);
  check(
    '治理-已发布版本重复 publish 幂等（200、idempotent=true）',
    govPubIdem.status === 200 &&
      govPubIdem.body.status === 'published' &&
      govPubIdem.body.idempotent === true,
  );

  // unpublish：published → unpublished（下架止血——目录可见性与下载口随版本状态自动收口）
  const govUnpub = await governAction('unpublish', govId, '1.0.0', auth);
  check(
    '治理-published 版本 unpublish 下架（200、无 idempotent 字段）',
    govUnpub.status === 200 &&
      govUnpub.body.status === 'unpublished' &&
      !('idempotent' in govUnpub.body),
  );
  const govHidden = await catalogEntryByName(GOV_PLUGIN);
  check(
    '治理-下架后匿名目录移除条目（可见性派生自版本状态）',
    govHidden.ok && govHidden.entry === undefined,
  );
  const govHiddenDetail = await app.inject({ method: 'GET', url: `/api/extensions/${govId}` });
  check('治理-下架后匿名详情 404（不泄露登记细节）', govHiddenDetail.statusCode === 404);
  const govHiddenDl = await app.inject({
    method: 'GET',
    url: `/api/extensions/${govId}/versions/1.0.0/download`,
  });
  check('治理-下架后该版本匿名下载 404（分发面收口）', govHiddenDl.statusCode === 404);
  const govChain = await detailRows(govId, auth);
  check(
    '治理-下架后 admin 详情版本链保留（版本行状态 unpublished）',
    govChain.ok && govChain.rows.length === 1 && govChain.rows[0]?.status === 'unpublished',
  );

  // 重新上架：unpublished → publish 过同一道机器闸门，匿名目录恢复可见
  const govRepub = await governAction('publish', govId, '1.0.0', auth);
  check(
    '治理-已下架版本重新 publish 上架（200、再过机器闸门、无 idempotent 字段）',
    govRepub.status === 200 &&
      govRepub.body.status === 'published' &&
      !('idempotent' in govRepub.body),
  );
  const govBack = await catalogEntryByName(GOV_PLUGIN);
  check(
    '治理-重新上架后匿名目录恢复条目',
    govBack.ok && govBack.entry !== undefined && govBack.entry.latest.version === '1.0.0',
  );

  // draft 无下架语义：新条目登记后保持 draft，unpublish → 400
  const draftPacked = packPluginSource(buildPluginDir(GOV_PLUGIN_DRAFT, 'govern-draft'));
  const draftSubmit = await postSubmit(
    extSubmitToken,
    { type: 'plugin', name: GOV_PLUGIN_DRAFT, version: '1.0.0', origin: 'original' },
    draftPacked.tarBuffer,
  );
  const draftUnpub = await governAction(
    'unpublish',
    draftSubmit.body.id as string | undefined,
    '1.0.0',
    auth,
  );
  check(
    '治理-draft 版本 unpublish 被拒（400 无下架语义；登记侧 draft 就位）',
    draftSubmit.status === 200 &&
      draftSubmit.body.status === 'draft' &&
      draftUnpub.status === 400 &&
      draftUnpub.body.error === 'draft 版本未发布，无下架语义',
  );

  // 非 admin：治理操作 admin 专属，普通会话 publish / unpublish 一律 403
  const userPub = await governAction('publish', govId, '1.0.0', {
    authorization: `Bearer ${userToken}`,
  });
  const userUnpub = await governAction('unpublish', govId, '1.0.0', {
    authorization: `Bearer ${userToken}`,
  });
  check(
    '治理-普通用户调 publish / unpublish 被拒（403）',
    userPub.status === 403 && userUnpub.status === 403,
  );

  // 红线闸门：含 .credentials.yaml 的目录直打 tar → draft → publish 422 → 版本保持 draft
  const redlineRoot = mkdtempSync(join(tmpdir(), 'ent-ext-redline-'));
  writeFileSync(
    join(redlineRoot, 'package.json'),
    `${JSON.stringify({ name: GOV_REDLINE_PLUGIN, version: '1.0.0' }, null, 2)}\n`,
    'utf8',
  );
  writeFileSync(join(redlineRoot, '.credentials.yaml'), 'apiKey: must-not-distribute\n', 'utf8');
  const redlineTarPath = `${redlineRoot}.tar`; // 归档落盘于打包目录之外（勿把 tar 自身打进归档）
  await packTar(redlineRoot, redlineTarPath);
  const redlineSubmit = await postSubmit(
    extSubmitToken,
    { type: 'plugin', name: GOV_REDLINE_PLUGIN, version: '1.0.0', origin: 'original' },
    readFileSync(redlineTarPath),
  );
  check(
    '红线-含凭据文件 tar 提交登记 draft（提交口不预检内容，审核时点才拦）',
    redlineSubmit.status === 200 && redlineSubmit.body.status === 'draft',
  );
  const redlinePub = await governAction(
    'publish',
    redlineSubmit.body.id as string | undefined,
    '1.0.0',
    auth,
  );
  const redlineViolations = Array.isArray(redlinePub.body.violations)
    ? (redlinePub.body.violations as Array<{ path?: unknown; rule?: unknown }>)
    : [];
  check(
    '红线-publish 被拦（422 红线扫描未通过、violations 含 .credentials.yaml 凭据项）',
    redlinePub.status === 422 &&
      redlinePub.body.error === '红线扫描未通过' &&
      redlineViolations.some(
        (v) => v.path === '.credentials.yaml' && v.rule === '凭据/身份/设置文件',
      ),
  );
  const redlineCat = await catalogEntryByName(GOV_REDLINE_PLUGIN);
  const redlineChain = await detailRows(redlineSubmit.body.id as string | undefined, auth);
  const redlineRow = redlineChain.rows.find((v) => v.version === '1.0.0');
  check(
    '红线-被拒版本保持 draft（匿名目录缺席 + admin 详情状态不变）',
    redlineCat.ok &&
      redlineCat.entry === undefined &&
      redlineChain.ok &&
      redlineRow?.status === 'draft',
  );

  // 兼容闸门：声明 "<0.0.1" 越界夹具；版本锚同源直调（真实 DB），按锚二分断言
  const anchor = await latestArtifactDesktopVersion();
  const incompatPacked = packPluginSource(
    buildGovernPluginDir(GOV_INCOMPAT_PLUGIN, { compatibility: { dsh: '<0.0.1' } }, 'incompat'),
  );
  const incompatSubmit = await postSubmit(
    extSubmitToken,
    { type: 'plugin', name: GOV_INCOMPAT_PLUGIN, version: '1.0.0', origin: 'original' },
    incompatPacked.tarBuffer,
  );
  const incompatPub = await governAction(
    'publish',
    incompatSubmit.body.id as string | undefined,
    '1.0.0',
    auth,
  );
  if (anchor !== null) {
    check(
      '兼容-越界声明 publish 被拦（422 incompatible_dsh、declared/anchor 回显）',
      incompatSubmit.status === 200 &&
        incompatSubmit.body.status === 'draft' &&
        incompatPub.status === 422 &&
        incompatPub.body.error === 'incompatible_dsh' &&
        incompatPub.body.declared === '<0.0.1' &&
        incompatPub.body.anchor === anchor,
    );
    const incompatChain = await detailRows(incompatSubmit.body.id as string | undefined, auth);
    const incompatRow = incompatChain.rows.find((v) => v.version === '1.0.0');
    check(
      '兼容-被拒版本保持 draft（机器闸门失败无持久化副作用）',
      incompatChain.ok && incompatRow?.status === 'draft',
    );
  } else {
    check(
      '兼容-无版本锚环境放行（无从判定不拒绝，200 published）',
      incompatSubmit.status === 200 &&
        incompatSubmit.body.status === 'draft' &&
        incompatPub.status === 200 &&
        incompatPub.body.status === 'published',
    );
    const incompatReview = await versionReview(
      incompatSubmit.body.id as string | undefined,
      '1.0.0',
      auth,
    );
    const incompatCheck = incompatReview.body.compatibilityCheck as
      { anchor?: unknown; range?: unknown; satisfied?: unknown } | undefined;
    check(
      '兼容-无锚 review 标注 satisfied null（判定呈现给人审裁量）',
      incompatReview.ok &&
        incompatCheck?.anchor === null &&
        incompatCheck?.range === '<0.0.1' &&
        incompatCheck?.satisfied === null,
    );
  }

  // 审核信息面：详情列表不含解包字段；admin 单版本 review 端点承载原断言
  const govSkillPacked = packSkillDir(buildSkillDir(GOV_SKILL, 'govern-skill'));
  const govSkillSubmit = await postSubmit(
    extSubmitToken,
    { type: 'skill', name: GOV_SKILL, origin: 'original', displayName: '验收治理技能' },
    govSkillPacked.tarBuffer,
  );
  const govSkillId = govSkillSubmit.body.id as string | undefined;
  const govSkillChain = await detailRows(govSkillId, auth);
  const govSkillRow = govSkillChain.rows.find((v) => v.version === '1');
  const govSkillReview = await versionReview(govSkillId, '1', auth);
  const govSkillDoc = govSkillReview.body.skillDocument as
    { body?: unknown; modelInvocation?: unknown; userInvocable?: unknown } | undefined;
  check(
    '审核面-技能详情行无 scan/dshhub（解包字段改走 review）',
    govSkillSubmit.status === 200 &&
      govSkillSubmit.body.status === 'published' &&
      govSkillChain.ok &&
      govSkillRow !== undefined &&
      !('dshhub' in govSkillRow) &&
      !('compatibilityCheck' in govSkillRow) &&
      !('skillDocument' in govSkillRow) &&
      !('scan' in govSkillRow),
  );
  const govAdminChain = await detailRows(govId, auth);
  const govAdminRow = govAdminChain.rows.find((v) => v.version === '1.0.0');
  const govPluginReview = await versionReview(govId, '1.0.0', auth);
  const govReviewDshhub = govPluginReview.body.dshhub;
  check(
    '审核面-详情行无 scan/dshhub；review 端点 dshhub 往返一致',
    govAdminChain.ok &&
      govAdminRow !== undefined &&
      !('dshhub' in govAdminRow) &&
      !('scan' in govAdminRow) &&
      govPluginReview.ok &&
      JSON.stringify(govReviewDshhub) === JSON.stringify(govDshhub),
  );
  const govCheck = govPluginReview.body.compatibilityCheck as
    { anchor?: unknown; range?: unknown; parsed?: unknown; satisfied?: unknown } | undefined;
  check(
    '审核面-review 插件 compatibilityCheck 四键（与锚环境一致）',
    govPluginReview.ok &&
      govCheck !== undefined &&
      Object.keys(govCheck).sort().join(',') === 'anchor,parsed,range,satisfied' &&
      govCheck.anchor === anchor &&
      govCheck.range === '>=0.0.0-0' &&
      govCheck.parsed === true &&
      govCheck.satisfied === (anchor === null ? null : true),
  );
  const govAnonChain = await detailRows(govId);
  const govAnonRow = govAnonChain.rows.find((v) => v.version === '1.0.0');
  const govAnonReview = await versionReview(govId, '1.0.0');
  check(
    '审核面-匿名详情无 submittedBy/scan；review 401',
    govAnonChain.ok &&
      govAnonRow !== undefined &&
      !('dshhub' in govAnonRow) &&
      !('compatibilityCheck' in govAnonRow) &&
      !('submittedBy' in govAnonRow) &&
      !('scan' in govAnonRow) &&
      govAnonReview.status === 401,
  );
  check(
    '审核面-治理技能 review 含 skillDocument（正文含 govern-skill marker、开关 undeclared、无 scan）',
    govSkillReview.ok &&
      govSkillDoc !== undefined &&
      typeof govSkillDoc.body === 'string' &&
      (govSkillDoc.body as string).includes('govern-skill') &&
      govSkillDoc.modelInvocation === 'undeclared' &&
      govSkillDoc.userInvocable === 'undeclared' &&
      !('scan' in govSkillReview.body),
  );
  check(
    '审核面-干净治理插件 review scan=clean 且 violations 为空',
    govPluginReview.ok &&
      govPluginReview.body.scan === 'clean' &&
      Array.isArray(govPluginReview.body.violations) &&
      (govPluginReview.body.violations as unknown[]).length === 0,
  );
  const redlineDetailRow = redlineChain.rows.find((v) => v.version === '1.0.0');
  const redlineReview = await versionReview(
    redlineSubmit.body.id as string | undefined,
    '1.0.0',
    auth,
  );
  check(
    '审核面-红线 draft 详情无 scan；review scan=violations 违例非空',
    redlineChain.ok &&
      redlineDetailRow !== undefined &&
      !('scan' in redlineDetailRow) &&
      redlineReview.ok &&
      redlineReview.body.scan === 'violations' &&
      Array.isArray(redlineReview.body.violations) &&
      (redlineReview.body.violations as unknown[]).length > 0,
  );

  // 技能治理路径：unpublish → 幂等 → republish（技能零机器检查，全程不产生 422）
  const skillUnpub = await governAction('unpublish', govSkillId, '1', auth);
  check(
    '技能治理-published 技能 unpublish 下架（200、无 idempotent 字段）',
    skillUnpub.status === 200 &&
      skillUnpub.body.status === 'unpublished' &&
      !('idempotent' in skillUnpub.body),
  );
  const skillUnpubIdem = await governAction('unpublish', govSkillId, '1', auth);
  check(
    '技能治理-已下架技能重复 unpublish 幂等（200、idempotent=true）',
    skillUnpubIdem.status === 200 &&
      skillUnpubIdem.body.status === 'unpublished' &&
      skillUnpubIdem.body.idempotent === true,
  );
  const skillRepub = await governAction('publish', govSkillId, '1', auth);
  check(
    '技能治理-技能重新上架（republish 200 published，零机器检查路径不产生 422）',
    skillRepub.status === 200 &&
      skillRepub.body.status === 'published' &&
      !('idempotent' in skillRepub.body),
  );
  const skillBack = await catalogEntryByName(GOV_SKILL);
  check(
    '技能治理-重新上架后匿名目录恢复条目',
    skillBack.ok && skillBack.entry !== undefined && skillBack.entry.latest.version === '1',
  );

  // ── K. admin 列表契约（管理页数据源：draft-only 可发现 + 来源元数据归因往返 + 状态机联动 + admin 专属）──
  // draft-only 夹具携带 upstream 来源全套元数据（upstreamRepo/upstreamVersion/license/
  // siblingPackages），归因走 username 回落链（测试账号未设 displayName）；发布/下架只断
  // 列表端点形状（目录/下载/详情可见性治理流段已覆盖不重复）；非 admin 守卫语义先行——
  // 普通会话 403、匿名（无凭据）401（requireAdmin 既有语义：先 requireUser 401、再角色 403）。
  const adminListByUser = await adminListEntries({ authorization: `Bearer ${userToken}` });
  const adminListAnonReq = await adminListEntries();
  check(
    '管理列表-普通用户被拒（403）且匿名被拒（401，守卫既有语义）',
    adminListByUser.status === 403 && adminListAnonReq.status === 401,
  );

  const adminListPacked = packPluginSource(buildPluginDir(ADMIN_LIST_PLUGIN, 'admin-list'), [
    buildSiblingDir(ADMIN_LIST_SIBLING),
  ]);
  const adminListSubmit = await postSubmit(
    extSubmitToken,
    {
      type: 'plugin',
      name: ADMIN_LIST_PLUGIN,
      version: '1.0.0',
      origin: 'upstream',
      upstreamRepo: 'https://example.com/verifym1g-repo',
      upstreamVersion: '0.9.0',
      license: 'MIT',
      siblingPackages: JSON.stringify([ADMIN_LIST_SIBLING]),
      displayName: '验收管理列表插件',
      description: 'admin 列表契约用例',
    },
    adminListPacked.tarBuffer,
  );
  const adminListId = adminListSubmit.body.id as string | undefined;
  const adminListBefore = await adminListEntries(auth);
  const adminListEntry = adminListBefore.entries.find((e) => e.name === ADMIN_LIST_PLUGIN);
  const adminListRow = adminListEntry?.versions.find((v) => v.version === '1.0.0');
  check(
    '管理列表-draft-only 条目对 admin 可见且字段往返一致（type/名称/来源元数据/关联包/指纹体积/归因 username 回落）',
    adminListSubmit.status === 200 &&
      adminListSubmit.body.status === 'draft' &&
      adminListBefore.ok &&
      adminListEntry !== undefined &&
      adminListEntry.id === adminListId &&
      adminListEntry.type === 'plugin' &&
      adminListEntry.displayName === '验收管理列表插件' &&
      adminListEntry.description === 'admin 列表契约用例' &&
      adminListRow !== undefined &&
      adminListRow.status === 'draft' &&
      adminListRow.sha256 === adminListSubmit.body.sha256 &&
      adminListRow.size === adminListSubmit.body.size &&
      adminListRow.origin === 'upstream' &&
      adminListRow.upstreamRepo === 'https://example.com/verifym1g-repo' &&
      adminListRow.upstreamVersion === '0.9.0' &&
      adminListRow.license === 'MIT' &&
      JSON.stringify(adminListRow.siblingPackages) === JSON.stringify([ADMIN_LIST_SIBLING]) &&
      adminListRow.submittedBy.id === userRow?.id &&
      adminListRow.submittedBy.displayName === USER,
  );
  check(
    '管理列表-版本行零解包形态（无 dshhub / compatibilityCheck / downloadUrl 字段）',
    adminListRow !== undefined &&
      !('dshhub' in adminListRow) &&
      !('compatibilityCheck' in adminListRow) &&
      !('downloadUrl' in adminListRow),
  );
  const adminListAnonCatalog = await catalogEntryByName(ADMIN_LIST_PLUGIN);
  check(
    '管理列表-draft-only 条目匿名目录缺席（既有派生可见性零回归）',
    adminListAnonCatalog.ok && adminListAnonCatalog.entry === undefined,
  );

  // 发布后：admin 列表版本状态刷新 published + 匿名目录出现（只断列表端点形状，不重复治理段断言）
  const adminListPub = await governAction('publish', adminListId, '1.0.0', auth);
  const adminListAfterPub = await adminListEntries(auth);
  const adminListPubRow = adminListAfterPub.entries
    .find((e) => e.name === ADMIN_LIST_PLUGIN)
    ?.versions.find((v) => v.version === '1.0.0');
  const adminListPubCatalog = await catalogEntryByName(ADMIN_LIST_PLUGIN);
  check(
    '管理列表-发布后版本状态 published 且匿名目录出现（观察面与目录联动）',
    adminListPub.status === 200 &&
      adminListPub.body.status === 'published' &&
      adminListPubRow?.status === 'published' &&
      adminListPubCatalog.ok &&
      adminListPubCatalog.entry !== undefined,
  );

  // 下架后：admin 列表版本状态转 unpublished + 匿名目录移除
  const adminListUnpub = await governAction('unpublish', adminListId, '1.0.0', auth);
  const adminListAfterUnpub = await adminListEntries(auth);
  const adminListUnpubRow = adminListAfterUnpub.entries
    .find((e) => e.name === ADMIN_LIST_PLUGIN)
    ?.versions.find((v) => v.version === '1.0.0');
  const adminListUnpubCatalog = await catalogEntryByName(ADMIN_LIST_PLUGIN);
  check(
    '管理列表-下架后版本状态 unpublished 且匿名目录移除（观察面与分发面同步）',
    adminListUnpub.status === 200 &&
      adminListUnpub.body.status === 'unpublished' &&
      adminListUnpubRow?.status === 'unpublished' &&
      adminListUnpubCatalog.ok &&
      adminListUnpubCatalog.entry === undefined,
  );

  // ── P. 消费浏览契约（插件侧 browseMarket 对真 server：匿名目录 × 本机安装状态）──
  // 与提交侧各段对照：提交 wire-format 已证（插件侧装配产物注入真实端点），本段证消费侧
  // 真实往返——browseMarket 内部经 fetch 走真实 HTTP（临时端口监听，非 inject），技能安装
  // 标记与插件本机包版本两套状态判据、孤儿警示、关键词过滤、entry 字段集合在真机契约面
  // 验收（字段漂移即 FAIL）。种子 = 技能两版本（提交即发布，内容差异驱动序号推进）+
  // 未装技能 + 插件发布版（admin publish）；夹具 home 模拟本机安装态（技能标记 v1 落后目录
  // v2 → 可升级；插件本机包同版本 → 已安装；孤儿标记名不在目录 → 下架警示）。
  marketBrowseFixtureRoot = mkdtempSync(join(tmpdir(), 'ent-ext-m2b-'));
  const browseSeedRoot = join(marketBrowseFixtureRoot, 'seed');
  const browseHome = marketBrowseFixtureRoot; // 夹具根即假 DSH_HOME（skills/ 与 profiles/ 在其下）

  // 种子技能 A：两版本（SKILL.md 内容差异驱动 sha256 差异 → 序号推进）；条目描述经提交
  // 字段落库（目录行 description 的来源）
  const browseSkillSeedDir = join(browseSeedRoot, BROWSE_SKILL);
  mkdirSync(browseSkillSeedDir, { recursive: true });
  writeFileSync(
    join(browseSkillSeedDir, 'SKILL.md'),
    `---\nname: ${BROWSE_SKILL}\ndescription: 消费段技能描述\n---\n\n# ${BROWSE_SKILL}\n\n消费段内容 v1\n`,
    'utf8',
  );
  const browseSubmit1 = await postSubmit(
    extSubmitToken,
    { type: 'skill', name: BROWSE_SKILL, origin: 'original', description: '消费段技能描述' },
    marketPack.packSkillDir(browseSkillSeedDir).tarBuffer,
  );
  check(
    '浏览段-种子技能 v1 提交即发布（序号 1）',
    browseSubmit1.status === 200 &&
      browseSubmit1.body.status === 'published' &&
      browseSubmit1.body.version === '1',
  );
  writeFileSync(
    join(browseSkillSeedDir, 'SKILL.md'),
    `---\nname: ${BROWSE_SKILL}\ndescription: 消费段技能描述\n---\n\n# ${BROWSE_SKILL}\n\n消费段内容 v2\n`,
    'utf8',
  );
  const browseSubmit2 = await postSubmit(
    extSubmitToken,
    { type: 'skill', name: BROWSE_SKILL, origin: 'original', description: '消费段技能描述' },
    marketPack.packSkillDir(browseSkillSeedDir).tarBuffer,
  );
  check(
    '浏览段-种子技能 v2 序号推进仍发布（目录最新 = v2）',
    browseSubmit2.status === 200 &&
      browseSubmit2.body.status === 'published' &&
      browseSubmit2.body.version === '2',
  );

  // 种子技能 B（未装用例：本机无目录无标记）与种子插件（发布版：本机已装同版本）
  const browseSkill2SeedDir = join(browseSeedRoot, BROWSE_SKILL2);
  mkdirSync(browseSkill2SeedDir, { recursive: true });
  writeFileSync(
    join(browseSkill2SeedDir, 'SKILL.md'),
    `---\nname: ${BROWSE_SKILL2}\ndescription: 消费段未装技能\n---\n`,
    'utf8',
  );
  const browseSubmit3 = await postSubmit(
    extSubmitToken,
    { type: 'skill', name: BROWSE_SKILL2, origin: 'original', description: '消费段未装技能描述' },
    marketPack.packSkillDir(browseSkill2SeedDir).tarBuffer,
  );
  check(
    '浏览段-种子未装技能提交即发布（序号 1）',
    browseSubmit3.status === 200 &&
      browseSubmit3.body.status === 'published' &&
      browseSubmit3.body.version === '1',
  );
  const browsePluginSeedDir = join(browseSeedRoot, BROWSE_PLUGIN);
  mkdirSync(browsePluginSeedDir, { recursive: true });
  writeFileSync(
    join(browsePluginSeedDir, 'package.json'),
    `${JSON.stringify(
      { name: BROWSE_PLUGIN, version: '1.0.0', dsh: { bundle: { patch: './cordis.patch.yml' } } },
      null,
      2,
    )}\n`,
    'utf8',
  );
  writeFileSync(join(browsePluginSeedDir, 'cordis.patch.yml'), '- insert: []\n', 'utf8');
  const browsePluginSubmit = await postSubmit(
    extSubmitToken,
    { type: 'plugin', name: BROWSE_PLUGIN, version: '1.0.0', origin: 'original' },
    marketPack.packPluginSource(browsePluginSeedDir, []).tarBuffer,
  );
  check(
    '浏览段-种子插件登记 draft（无 dshhub 声明，机器闸门未声明路径）',
    browsePluginSubmit.status === 200 && browsePluginSubmit.body.status === 'draft',
  );
  const browsePluginId = browsePluginSubmit.body.id as string | undefined;
  const browsePluginPublish = await governAction('publish', browsePluginId, '1.0.0', auth);
  check(
    '浏览段-种子插件 admin publish 进目录',
    browsePluginPublish.status === 200 && browsePluginPublish.body.status === 'published',
  );

  // 夹具 home（假 DSH_HOME）：技能安装标记（v1 落后目录 v2）+ 孤儿标记 + 插件本机包
  const browseHomeSkillDir = join(browseHome, 'skills', BROWSE_SKILL);
  mkdirSync(browseHomeSkillDir, { recursive: true });
  writeFileSync(
    join(browseHomeSkillDir, 'SKILL.md'),
    `---\nname: ${BROWSE_SKILL}\ndescription: 本机安装态技能\n---\n`,
    'utf8',
  );
  writeFileSync(
    join(browseHomeSkillDir, '.market-install.json'),
    JSON.stringify({
      entryId: typeof browseSubmit1.body.id === 'string' ? browseSubmit1.body.id : uuidv7(),
      version: '1',
    }),
    'utf8',
  );
  const browseOrphanDir = join(browseHome, 'skills', BROWSE_ORPHAN);
  mkdirSync(browseOrphanDir, { recursive: true });
  writeFileSync(
    join(browseOrphanDir, 'SKILL.md'),
    `---\nname: ${BROWSE_ORPHAN}\ndescription: 孤儿技能\n---\n`,
    'utf8',
  );
  writeFileSync(
    join(browseOrphanDir, '.market-install.json'),
    JSON.stringify({ entryId: uuidv7(), version: '9' }),
    'utf8',
  );
  const browseLocalPkgDir = join(browseHome, 'profiles', 'desktop', 'node_modules', BROWSE_PLUGIN);
  mkdirSync(browseLocalPkgDir, { recursive: true });
  writeFileSync(
    join(browseLocalPkgDir, 'package.json'),
    JSON.stringify({ name: BROWSE_PLUGIN, version: '1.0.0' }),
    'utf8',
  );

  // 真实 HTTP 往返：临时端口监听（browseMarket 的 fetch 打真实网络栈而非 inject——消费
  // wire-format 的完整证明；finally 的 app.close() 一并收掉监听句柄）
  await app.listen({ port: 0, host: '127.0.0.1' });
  const browseListenAddr = app.server.address();
  if (browseListenAddr === null || typeof browseListenAddr === 'string') {
    throw new Error('浏览段临时监听地址获取失败（端口监听未就位）');
  }
  const browseServerUrl = `http://127.0.0.1:${browseListenAddr.port}`;

  // 全量浏览（匿名零凭据——不携带任何 Authorization）
  const browseFull = await market.browseMarket({ dshHome: browseHome, serverUrl: browseServerUrl });
  const browseOk = browseFull?.ok === true;
  const browseValue = browseOk
    ? browseFull.value
    : { entries: [] as unknown[], orphaned: [] as unknown[], note: '' };
  const browseEntries: Array<Record<string, unknown>> = Array.isArray(browseValue.entries)
    ? browseValue.entries
    : [];
  const browseOrphaned: Array<Record<string, unknown>> = Array.isArray(browseValue.orphaned)
    ? browseValue.orphaned
    : [];
  const browseSkillEntry = browseEntries.find((e) => e.name === BROWSE_SKILL);
  const browsePluginEntry = browseEntries.find((e) => e.name === BROWSE_PLUGIN);
  const browseUninstalledEntry = browseEntries.find((e) => e.name === BROWSE_SKILL2);
  check(
    '浏览段-全量拉取成功（匿名零凭据 + 真实 HTTP 往返）',
    browseOk === true &&
      typeof browseValue.note === 'string' &&
      browseValue.note.includes('plugin_install'),
  );
  check(
    '浏览段-可升级技能状态（latest 2、本机标记 1、upgradable、体积随 v2）',
    browseSkillEntry !== undefined &&
      browseSkillEntry.type === 'skill' &&
      browseSkillEntry.latestVersion === '2' &&
      browseSkillEntry.installed === true &&
      browseSkillEntry.installedVersion === '1' &&
      browseSkillEntry.upgradable === true &&
      browseSkillEntry.sizeBytes === browseSubmit2.body.size,
  );
  check(
    '浏览段-技能条目字段集合精确（description 在位、displayName 缺省省略、无多余字段）',
    Object.keys(browseSkillEntry ?? {})
      .sort()
      .join(',') ===
      'description,id,installed,installedVersion,latestVersion,name,sizeBytes,type,upgradable',
  );
  check(
    '浏览段-插件已安装同版本（本机包 version 等值比较、无 upgradable）',
    browsePluginEntry !== undefined &&
      browsePluginEntry.type === 'plugin' &&
      browsePluginEntry.latestVersion === '1.0.0' &&
      browsePluginEntry.installed === true &&
      browsePluginEntry.installedVersion === '1.0.0' &&
      !('upgradable' in browsePluginEntry),
  );
  check(
    '浏览段-插件条目字段集合精确（无展示字段、无多余字段）',
    Object.keys(browsePluginEntry ?? {})
      .sort()
      .join(',') === 'id,installed,installedVersion,latestVersion,name,sizeBytes,type',
  );
  check(
    '浏览段-未装条目状态（installed=false、无 installedVersion/upgradable）',
    browseUninstalledEntry !== undefined &&
      browseUninstalledEntry.installed === false &&
      !('installedVersion' in browseUninstalledEntry) &&
      !('upgradable' in browseUninstalledEntry),
  );
  check(
    '浏览段-未装条目字段集合精确',
    Object.keys(browseUninstalledEntry ?? {})
      .sort()
      .join(',') === 'description,id,installed,latestVersion,name,sizeBytes,type',
  );
  check(
    '浏览段-孤儿警示（本机标记名不在目录 → orphaned 名字与标记版本；插件无标记通道不产生孤儿）',
    browseOrphaned.length === 1 &&
      browseOrphaned[0]?.name === BROWSE_ORPHAN &&
      browseOrphaned[0]?.installedVersion === '9',
  );

  // 关键词检索：段后缀大写命中段内三条目（大小写不敏感）+ 排序（技能组在前、组内名称升序）
  // + 孤儿警示不受过滤影响；无意义词空列表 + 检索引导 note
  const browseKeyword = await market.browseMarket({
    dshHome: browseHome,
    serverUrl: browseServerUrl,
    keyword: SUFFIX_BROWSE.toUpperCase(),
  });
  const browseKeywordOk = browseKeyword?.ok === true;
  const browseKeywordEntries: Array<Record<string, unknown>> =
    browseKeywordOk && Array.isArray(browseKeyword.value.entries)
      ? browseKeyword.value.entries
      : [];
  const browseKeywordOrphaned: Array<Record<string, unknown>> =
    browseKeywordOk && Array.isArray(browseKeyword.value.orphaned)
      ? browseKeyword.value.orphaned
      : [];
  check(
    '浏览段-关键词命中过滤（大小写不敏感、命中段内三条目、排序确定性）',
    browseKeywordOk === true &&
      browseKeywordEntries.map((e) => e.name).join(',') ===
        `${BROWSE_SKILL},${BROWSE_SKILL2},${BROWSE_PLUGIN}`,
  );
  check(
    '浏览段-关键词过滤不影响孤儿警示（警示完整性优先）',
    browseKeywordOrphaned.length === 1 && browseKeywordOrphaned[0]?.name === BROWSE_ORPHAN,
  );
  const browseMiss = await market.browseMarket({
    dshHome: browseHome,
    serverUrl: browseServerUrl,
    keyword: `${SUFFIX_BROWSE}-no-such-thing`,
  });
  check(
    '浏览段-关键词无命中（空列表 + 检索引导 note）',
    browseMiss?.ok === true &&
      Array.isArray(browseMiss.value.entries) &&
      browseMiss.value.entries.length === 0 &&
      typeof browseMiss.value.note === 'string' &&
      browseMiss.value.note.includes('未命中'),
  );

  // ── Q. 技能安装契约（插件侧 installExtension 对真 server：匿名下载 → 事务落位全链）──
  // 复用浏览段的真实 HTTP 监听（同一 app 实例与端口；installExtension 内部 fetch 打真实网络栈——
  // 下载链路完整证明）。种子走真实提交链（extSubmitToken + vendored 打包器——与会话内
  // plugin_submit 同一 wire-format）。夹具 home 模拟本机安装态：技能 A 两版本走安装 →
  // 升级（清残留）→ 幂等重装；技能 B 预置本机自建同名目录走确认两路；同名对走歧义与
  // type 消歧（命中插件 → 插件链，verify 进程非桌面宿主 → CLI 定位失败诚实错误）；
  // 防护用例直调 applySkillInstall 验证事务级校验失败零破坏。
  marketInstallFixtureRoot = mkdtempSync(join(tmpdir(), 'ent-ext-m2c-'));
  const installHome = marketInstallFixtureRoot; // 夹具根即假 DSH_HOME（skills/ 在其下）
  const installServerUrl = browseServerUrl; // 同一真实监听（浏览段已 listen，finally 统一收口）

  // 种子技能 A：v1（内容甲 + v1 独有支撑文件）→ v2（内容乙）——安装/升级/幂等链驱动。
  // 夹具支撑文件名用 ASCII：本机 node 的 rmSync 对中文文件名的单文件删除存在静默失效怪癖
  //（unlink 正常、目录递归删除正常——种子变更须可靠删除，产品安装事务不受影响）
  const installSkillSeedDir = buildSkillDir(INSTALL_SKILL, '安装链内容甲');
  writeFileSync(join(installSkillSeedDir, 'v1-only.md'), '旧版独有支撑文件', 'utf8');
  const installSubmit1 = await postSubmit(
    extSubmitToken,
    { type: 'skill', name: INSTALL_SKILL, origin: 'original', description: '安装段技能' },
    marketPack.packSkillDir(installSkillSeedDir).tarBuffer,
  );
  const installEntryId = typeof installSubmit1.body.id === 'string' ? installSubmit1.body.id : '';
  check(
    '安装段-种子技能 v1 提交即发布（序号 1）',
    installSubmit1.status === 200 &&
      installSubmit1.body.status === 'published' &&
      installSubmit1.body.version === '1',
  );

  // 全新安装：结果形态 + 落位内容 + 安装标记（entryId = 目录实际条目 id）
  const install1 = await market.installExtension({
    dshHome: installHome,
    serverUrl: installServerUrl,
    name: INSTALL_SKILL,
  });
  const install1Value = install1?.ok === true ? install1.value : null;
  check(
    '安装段-全新安装成功（result installed、结果字段集合精确）',
    install1Value !== null &&
      install1Value.type === 'skill' &&
      install1Value.name === INSTALL_SKILL &&
      install1Value.version === '1' &&
      install1Value.result === 'installed' &&
      install1Value.sha256 === installSubmit1.body.sha256 &&
      Object.keys(install1Value).sort().join(',') === 'name,result,sha256,sizeBytes,type,version',
  );
  check(
    '安装段-落位内容与安装标记（内容甲 + 独有支撑文件 + entryId/version 恰两字段）',
    readFileSync(join(installHome, 'skills', INSTALL_SKILL, 'SKILL.md'), 'utf8').includes(
      '安装链内容甲',
    ) &&
      existsSync(join(installHome, 'skills', INSTALL_SKILL, 'v1-only.md')) &&
      JSON.parse(
        readFileSync(join(installHome, 'skills', INSTALL_SKILL, market.MARKER_FILE), 'utf8'),
      ).entryId === installEntryId &&
      JSON.parse(
        readFileSync(join(installHome, 'skills', INSTALL_SKILL, market.MARKER_FILE), 'utf8'),
      ).version === '1',
  );

  // v2 提交 → 升级（previousVersion + 整目录清空重建：残留文件消失）。
  // 种子先行移除 v1 独有支撑文件——v2 tar 不含该文件，落位后其消失才能证明清空重建而非增量合并
  rmSync(join(installSkillSeedDir, 'v1-only.md'), { force: true });
  writeFileSync(
    join(installSkillSeedDir, 'SKILL.md'),
    `---\nname: ${INSTALL_SKILL}\n---\n\n# ${INSTALL_SKILL}\n\n安装链内容乙\n`,
    'utf8',
  );
  const installSubmit2 = await postSubmit(
    extSubmitToken,
    { type: 'skill', name: INSTALL_SKILL, origin: 'original' },
    marketPack.packSkillDir(installSkillSeedDir).tarBuffer,
  );
  check(
    '安装段-种子技能 v2 序号推进（目录最新 = v2）',
    installSubmit2.status === 200 && installSubmit2.body.version === '2',
  );
  const install2 = await market.installExtension({
    dshHome: installHome,
    serverUrl: installServerUrl,
    name: INSTALL_SKILL,
  });
  const install2Value = install2?.ok === true ? install2.value : null;
  check(
    '安装段-升级成功（result upgraded、previousVersion 1、字段集合精确）',
    install2Value !== null &&
      install2Value.result === 'upgraded' &&
      install2Value.previousVersion === '1' &&
      install2Value.version === '2' &&
      Object.keys(install2Value).sort().join(',') ===
        'name,previousVersion,result,sha256,sizeBytes,type,version',
  );
  check(
    '安装段-升级清残留（内容乙在位、v1 独有支撑文件消失、标记更新 v2）',
    readFileSync(join(installHome, 'skills', INSTALL_SKILL, 'SKILL.md'), 'utf8').includes(
      '安装链内容乙',
    ) &&
      !existsSync(join(installHome, 'skills', INSTALL_SKILL, 'v1-only.md')) &&
      JSON.parse(
        readFileSync(join(installHome, 'skills', INSTALL_SKILL, market.MARKER_FILE), 'utf8'),
      ).version === '2',
  );

  // 同版本重复安装：完整重装事务幂等收敛
  const install3 = await market.installExtension({
    dshHome: installHome,
    serverUrl: installServerUrl,
    name: INSTALL_SKILL,
  });
  const install3Value = install3?.ok === true ? install3.value : null;
  check(
    '安装段-同版本重装幂等（result reinstalled、idempotent true、previousVersion 2）',
    install3Value !== null &&
      install3Value.result === 'reinstalled' &&
      install3Value.idempotent === true &&
      install3Value.previousVersion === '2' &&
      Object.keys(install3Value).sort().join(',') ===
        'idempotent,name,previousVersion,result,sha256,sizeBytes,type,version',
  );

  // browseMarket 复核（浏览段交接的闭环：安装后状态翻转，且本段夹具零孤儿）
  const installBrowse = await market.browseMarket({
    dshHome: installHome,
    serverUrl: installServerUrl,
    keyword: SUFFIX_INSTALL.toUpperCase(),
  });
  const installBrowseOk = installBrowse?.ok === true;
  const installBrowseEntries: Array<Record<string, unknown>> =
    installBrowseOk && Array.isArray(installBrowse.value.entries)
      ? installBrowse.value.entries
      : [];
  const installBrowseOrphaned: Array<Record<string, unknown>> =
    installBrowseOk && Array.isArray(installBrowse.value.orphaned)
      ? installBrowse.value.orphaned
      : [];
  const installedSkillEntry = installBrowseEntries.find((e) => e.name === INSTALL_SKILL);
  check(
    '安装段-browseMarket 复核（已安装 v2 无 upgradable、安装段零孤儿）',
    installedSkillEntry !== undefined &&
      installedSkillEntry.installed === true &&
      installedSkillEntry.installedVersion === '2' &&
      !('upgradable' in installedSkillEntry) &&
      installBrowseOrphaned.length === 0,
  );

  // 确认两路（技能 B：本机预置自建同名目录，无安装标记）
  const localBSkillDir = join(installHome, 'skills', INSTALL_SKILL_B);
  mkdirSync(localBSkillDir, { recursive: true });
  writeFileSync(join(localBSkillDir, 'SKILL.md'), '本机自建内容乙', 'utf8');
  writeFileSync(join(localBSkillDir, '自建独有.md'), '自建独有支撑', 'utf8');
  const installSeedB = buildSkillDir(INSTALL_SKILL_B, '安装段技能乙市场版');
  const installSubmitB = await postSubmit(
    extSubmitToken,
    { type: 'skill', name: INSTALL_SKILL_B, origin: 'original' },
    marketPack.packSkillDir(installSeedB).tarBuffer,
  );
  check(
    '安装段-种子技能 B 提交即发布（序号 1）',
    installSubmitB.status === 200 && installSubmitB.body.status === 'published',
  );
  const confirmAbort = await market.installExtension({
    dshHome: installHome,
    serverUrl: installServerUrl,
    name: INSTALL_SKILL_B,
  });
  const confirmAbortValue = confirmAbort?.ok === true ? confirmAbort.value : null;
  check(
    '安装段-本机自建未确认中止（confirmRequired、字段集合精确、警示含丢失）',
    confirmAbortValue !== null &&
      confirmAbortValue.confirmRequired === true &&
      confirmAbortValue.name === INSTALL_SKILL_B &&
      confirmAbortValue.version === '1' &&
      typeof confirmAbortValue.message === 'string' &&
      confirmAbortValue.message.includes('丢失') &&
      Object.keys(confirmAbortValue).sort().join(',') ===
        'confirmRequired,message,name,type,version',
  );
  check(
    '安装段-未确认时本机内容逐字节原样（自建独有文件在位、无安装标记）',
    readFileSync(join(localBSkillDir, 'SKILL.md'), 'utf8') === '本机自建内容乙' &&
      existsSync(join(localBSkillDir, '自建独有.md')) &&
      !existsSync(join(localBSkillDir, market.MARKER_FILE)),
  );
  const confirmPass = await market.installExtension({
    dshHome: installHome,
    serverUrl: installServerUrl,
    name: INSTALL_SKILL_B,
    confirm: true,
  });
  const confirmPassValue = confirmPass?.ok === true ? confirmPass.value : null;
  check(
    '安装段-确认后覆盖落地（result installed、overwrittenLocal、市场版内容 + 标记写入）',
    confirmPassValue !== null &&
      confirmPassValue.result === 'installed' &&
      confirmPassValue.overwrittenLocal === true &&
      readFileSync(join(localBSkillDir, 'SKILL.md'), 'utf8').includes('安装段技能乙市场版') &&
      !existsSync(join(localBSkillDir, '自建独有.md')) &&
      existsSync(join(localBSkillDir, market.MARKER_FILE)),
  );

  // 同名对（技能 + 插件同名均已发布）：歧义引导 + type 消歧两路
  const dupSkillSeedDir = buildSkillDir(INSTALL_DUP, '同名对技能');
  const dupSkillSubmit = await postSubmit(
    extSubmitToken,
    { type: 'skill', name: INSTALL_DUP, origin: 'original' },
    marketPack.packSkillDir(dupSkillSeedDir).tarBuffer,
  );
  const dupPluginSeedDir = buildPluginDir(INSTALL_DUP, '同名对插件');
  const dupPluginSubmit = await postSubmit(
    extSubmitToken,
    { type: 'plugin', name: INSTALL_DUP, version: '1.0.0', origin: 'original' },
    marketPack.packPluginSource(dupPluginSeedDir, []).tarBuffer,
  );
  const dupPluginId =
    typeof dupPluginSubmit.body.id === 'string' ? dupPluginSubmit.body.id : undefined;
  const dupPluginPublish = await governAction('publish', dupPluginId, '1.0.0', auth);
  check(
    '安装段-同名对种子就位（技能与插件同名均发布）',
    dupSkillSubmit.status === 200 &&
      dupSkillSubmit.body.status === 'published' &&
      dupPluginPublish.status === 200,
  );
  const dupAmbiguous = await market.installExtension({
    dshHome: installHome,
    serverUrl: installServerUrl,
    name: INSTALL_DUP,
  });
  check(
    '安装段-同名歧义引导（指引 type 参数消歧）',
    dupAmbiguous?.ok === false &&
      typeof dupAmbiguous.message === 'string' &&
      dupAmbiguous.message.includes('type'),
  );
  // type 消歧命中插件 → 插件安装链；verify 进程非桌面宿主（CLI 锚未命中）→ 定位失败
  // 诚实错误（官方通道唯一、无裸 pnpm 回退——插件安装契约段的真实链路由注入假执行器覆盖）
  const dupPluginRoute = await market.installExtension({
    dshHome: installHome,
    serverUrl: installServerUrl,
    name: INSTALL_DUP,
    type: 'plugin',
  });
  check(
    '安装段-type 消歧命中插件 → 插件链（verify 进程无 CLI 锚 → 定位失败诚实中文错误）',
    dupPluginRoute?.ok === false &&
      typeof dupPluginRoute.message === 'string' &&
      dupPluginRoute.message.includes('未能在本机定位官方 DSH 命令行'),
  );
  const dupSkillRoute = await market.installExtension({
    dshHome: installHome,
    serverUrl: installServerUrl,
    name: INSTALL_DUP,
    type: 'skill',
  });
  check(
    '安装段-type 消歧命中技能 → 正常安装（同名场景技能分支可达）',
    dupSkillRoute?.ok === true &&
      dupSkillRoute.value?.result === 'installed' &&
      dupSkillRoute.value?.version === '1',
  );
  const installMiss = await market.installExtension({
    dshHome: installHome,
    serverUrl: installServerUrl,
    name: `${SUFFIX_INSTALL}-no-such`,
  });
  check(
    '安装段-未命中引导（含 plugin_market 浏览引导）',
    installMiss?.ok === false &&
      typeof installMiss.message === 'string' &&
      installMiss.message.includes('plugin_market'),
  );

  // 事务级防护（applySkillInstall 直调——不触网络）：篡改字节指纹失败目录原样；根名不符拒绝
  const guardSeedDir = buildSkillDir(`${SUFFIX_INSTALL}-guard-src`, '防护用例技能');
  const guardPacked = marketPack.packSkillDir(guardSeedDir);
  const guardTargetName = `${SUFFIX_INSTALL}-guard-target`;
  const guardTar = Buffer.from(guardPacked.tarBuffer);
  guardTar.writeUInt8(guardTar.readUInt8(5) ^ 0xff, 5); // 头部字节篡改 → sha256 偏离
  const guardFingerprint = await market.applySkillInstall(
    installHome,
    { name: guardTargetName, entryId: 'guard-entry-id', version: '1', sha256: guardPacked.sha256 },
    guardTar,
  );
  check(
    '安装段-指纹失败目录原样（破坏性步骤前置中止，目标不创建）',
    guardFingerprint?.ok === false &&
      typeof guardFingerprint.message === 'string' &&
      guardFingerprint.message.includes('指纹') &&
      !existsSync(join(installHome, 'skills', guardTargetName)),
  );
  const guardRootMismatch = await market.applySkillInstall(
    installHome,
    { name: guardTargetName, entryId: 'guard-entry-id', version: '1', sha256: guardPacked.sha256 },
    guardPacked.tarBuffer,
  );
  check(
    '安装段-根名不符拒绝（打包名与条目名不一致，目标不创建）',
    guardRootMismatch?.ok === false &&
      typeof guardRootMismatch.message === 'string' &&
      guardRootMismatch.message.includes('不符') &&
      !existsSync(join(installHome, 'skills', guardTargetName)),
  );

  // ── R. 插件安装契约（插件侧 installExtension 插件分支对真 server：真实下载链 + 注入假执行器）──
  // CLI 真实通道不在本段（verify 进程非桌面宿主；真机走查覆盖官方通道行为），分层诚实：
  // 假执行器记录契约形状（cliPath/tarPath/dshHome/timeoutMs）并按 package/ 布局把暂存 tar
  // 物化进夹具 home 的 profile node_modules——bundled 落位模拟，同时端到端校验 cli-tar 转换
  // 产物。种子走真实提交链（家族主包 + 关联包，两版本）。下载链路打真实网络栈（复用监听）。
  marketPluginInstallFixtureRoot = mkdtempSync(join(tmpdir(), 'ent-ext-m2d-'));
  const pinstallHome = marketPluginInstallFixtureRoot; // 夹具根即假 DSH_HOME（profiles/ 与 .market-cache 在其下）
  const pinstallServerUrl = browseServerUrl; // 同一真实监听（浏览段已 listen，finally 统一收口）

  // 假执行器（bundled 落位模拟；mode 控制失败/不落位）
  const pinstallCalls: Array<Record<string, unknown>> = [];
  const pinstallExecAdd =
    (mode: 'full' | 'fail' | 'noop') =>
    async ({ cliPath, tarPath, dshHome, timeoutMs }: Record<string, unknown>) => {
      pinstallCalls.push({ cliPath, tarPath, dshHome, timeoutMs, mode });
      if (mode === 'fail') {
        return { ok: false, message: '官方插件安装命令失败（退出码 1）：依赖解析失败（假执行器）' };
      }
      if (mode === 'noop') return { ok: true, stdoutTail: '', stderrTail: '' };
      const staged: Array<{ path: string; type: string; data: Buffer }> = market.parseTarEntries(
        readFileSync(tarPath as string),
      );
      const rootPkg = JSON.parse(
        staged.find((e) => e.path === 'package/package.json')?.data.toString('utf8') ?? '{}',
      ) as { name: string };
      const pkgRoot = join(
        dshHome as string,
        'profiles',
        'desktop',
        'node_modules',
        ...rootPkg.name.split('/'),
      );
      for (const e of staged) {
        if (!e.path.startsWith('package/')) continue;
        const rest = e.path.slice('package/'.length);
        const dest = join(pkgRoot, rest);
        if (e.type === 'dir') mkdirSync(dest, { recursive: true });
        else {
          mkdirSync(dirname(dest), { recursive: true });
          writeFileSync(dest, e.data);
        }
      }
      return { ok: true, stdoutTail: '', stderrTail: '' };
    };
  const pinstallLandedPkg = (name: string) =>
    join(pinstallHome, 'profiles', 'desktop', 'node_modules', ...name.split('/'), 'package.json');

  // 种子家族 v1：主包（插件契约形态）+ 关联包 → 提交 draft → admin publish
  const pinstallMainDir = mkdtempSync(join(tmpdir(), 'ent-ext-m2d-main-'));
  mkdirSync(join(pinstallMainDir, 'lib'), { recursive: true });
  writeFileSync(
    join(pinstallMainDir, 'package.json'),
    `${JSON.stringify(
      {
        name: PINSTALL_PLUGIN,
        version: '0.1.0',
        type: 'module',
        main: 'lib/index.js',
        dsh: { bundle: { patch: './cordis.patch.yml' } },
      },
      null,
      2,
    )}\n`,
    'utf8',
  );
  writeFileSync(
    join(pinstallMainDir, 'cordis.patch.yml'),
    `- insert: []\n# ${PINSTALL_PLUGIN}\n`,
    'utf8',
  );
  writeFileSync(join(pinstallMainDir, 'lib', 'index.js'), `export const v = 'v1';\n`, 'utf8');
  const pinstallSibDir = mkdtempSync(join(tmpdir(), 'ent-ext-m2d-sib-'));
  writeFileSync(
    join(pinstallSibDir, 'package.json'),
    `${JSON.stringify({ name: PINSTALL_SIBLING, version: '0.1.0', type: 'module' }, null, 2)}\n`,
    'utf8',
  );
  const pinstallPacked1 = marketPack.packPluginSource(pinstallMainDir, [pinstallSibDir]);
  const pinstallSubmit1 = await postSubmit(
    extSubmitToken,
    { type: 'plugin', name: PINSTALL_PLUGIN, version: '0.1.0', origin: 'original' },
    pinstallPacked1.tarBuffer,
  );
  const pinstallEntryId =
    typeof pinstallSubmit1.body.id === 'string' ? pinstallSubmit1.body.id : '';
  const pinstallPublish1 = await governAction('publish', pinstallEntryId, '0.1.0', auth);
  check(
    '插件段-种子家族 v1 发布进目录（draft → admin publish）',
    pinstallSubmit1.status === 200 &&
      pinstallSubmit1.body.status === 'draft' &&
      pinstallPublish1.status === 200 &&
      pinstallPublish1.body.status === 'published',
  );

  // 全新安装：结果形态 + 暂存形态（package/ 前缀 + bundle 注入）+ 契约形状 + bundled 落位
  const pinstall1 = await market.installExtension({
    dshHome: pinstallHome,
    serverUrl: pinstallServerUrl,
    name: PINSTALL_PLUGIN,
    cliPath: '<fake-m2d-cli>',
    execAdd: pinstallExecAdd('full'),
  });
  const pinstall1Value = pinstall1?.ok === true ? pinstall1.value : null;
  const pinstallStagedPath = join(pinstallHome, '.market-cache', `${pinstallEntryId}.tar`);
  const pinstallStaged: Array<{ path: string; type: string; data: Buffer }> = existsSync(
    pinstallStagedPath,
  )
    ? market.parseTarEntries(readFileSync(pinstallStagedPath))
    : [];
  const pinstallStagedPkg = pinstallStaged.find((e) => e.path === 'package/package.json');
  const pinstallStagedPkgJson = pinstallStagedPkg
    ? (JSON.parse(pinstallStagedPkg.data.toString('utf8')) as { bundleDependencies?: string[] })
    : {};
  const pinstallCliShape = pinstallCalls[pinstallCalls.length - 1];
  check(
    '插件段-全新安装成功（result installed、家族 siblingPackages、字段集合精确、指纹 = 服务端登记）',
    pinstall1Value !== null &&
      pinstall1Value.type === 'plugin' &&
      pinstall1Value.name === PINSTALL_PLUGIN &&
      pinstall1Value.version === '0.1.0' &&
      pinstall1Value.result === 'installed' &&
      JSON.stringify(pinstall1Value.siblingPackages) === JSON.stringify([PINSTALL_SIBLING]) &&
      pinstall1Value.sha256 === pinstallSubmit1.body.sha256 &&
      Object.keys(pinstall1Value).sort().join(',') ===
        'name,result,sha256,siblingPackages,sizeBytes,type,version',
  );
  check(
    '插件段-暂存 tar 形态（package/ 前缀全条目 + 首条目目录 + bundleDependencies 注入）',
    pinstallStaged.length > 0 &&
      pinstallStaged[0]?.path === 'package' &&
      pinstallStaged.every((e) => e.path === 'package' || e.path.startsWith('package/')) &&
      JSON.stringify(pinstallStagedPkgJson.bundleDependencies) ===
        JSON.stringify([PINSTALL_SIBLING]),
  );
  check(
    '插件段-CLI 契约形状（暂存稳定路径 + cliPath/dshHome 透传、timeout 缺省）',
    pinstallCliShape?.cliPath === '<fake-m2d-cli>' &&
      pinstallCliShape?.tarPath === pinstallStagedPath &&
      pinstallCliShape?.dshHome === pinstallHome &&
      pinstallCliShape?.timeoutMs === undefined,
  );
  check(
    '插件段-bundled 落位（主包根直属 + 关联包主包内嵌 node_modules）',
    JSON.parse(readFileSync(pinstallLandedPkg(PINSTALL_PLUGIN), 'utf8')).name === PINSTALL_PLUGIN &&
      existsSync(
        join(
          pinstallHome,
          'profiles',
          'desktop',
          'node_modules',
          PINSTALL_PLUGIN,
          'node_modules',
          PINSTALL_SIBLING,
          'package.json',
        ),
      ),
  );
  const pinstallBrowse1 = await market.browseMarket({
    dshHome: pinstallHome,
    serverUrl: pinstallServerUrl,
    keyword: SUFFIX_PLUGIN_INSTALL.toUpperCase(),
  });
  const pinstallBrowse1Entries: Array<Record<string, unknown>> =
    pinstallBrowse1?.ok === true && Array.isArray(pinstallBrowse1.value.entries)
      ? pinstallBrowse1.value.entries
      : [];
  const pinstallBrowse1Entry = pinstallBrowse1Entries.find((e) => e.name === PINSTALL_PLUGIN);
  check(
    '插件段-browseMarket 复核（已安装 v0.1.0 无 upgradable）',
    pinstallBrowse1Entry !== undefined &&
      pinstallBrowse1Entry.installed === true &&
      pinstallBrowse1Entry.installedVersion === '0.1.0' &&
      !('upgradable' in pinstallBrowse1Entry),
  );

  // v2 提交 + 发布 → 升级（同路径重装新版：previousVersion + 暂存路径不变 + 读回 v2）
  writeFileSync(
    join(pinstallMainDir, 'package.json'),
    `${JSON.stringify(
      {
        name: PINSTALL_PLUGIN,
        version: '0.2.0',
        type: 'module',
        main: 'lib/index.js',
        dsh: { bundle: { patch: './cordis.patch.yml' } },
      },
      null,
      2,
    )}\n`,
    'utf8',
  );
  const pinstallPacked2 = marketPack.packPluginSource(pinstallMainDir, [pinstallSibDir]);
  const pinstallSubmit2 = await postSubmit(
    extSubmitToken,
    { type: 'plugin', name: PINSTALL_PLUGIN, version: '0.2.0', origin: 'original' },
    pinstallPacked2.tarBuffer,
  );
  const pinstallPublish2 = await governAction('publish', pinstallEntryId, '0.2.0', auth);
  check(
    '插件段-种子家族 v2 发布进目录（目录最新 = v2）',
    pinstallSubmit2.status === 200 && pinstallPublish2.status === 200,
  );
  const pinstall2 = await market.installExtension({
    dshHome: pinstallHome,
    serverUrl: pinstallServerUrl,
    name: PINSTALL_PLUGIN,
    cliPath: '<fake-m2d-cli>',
    execAdd: pinstallExecAdd('full'),
  });
  const pinstall2Value = pinstall2?.ok === true ? pinstall2.value : null;
  const pinstall2CliShape = pinstallCalls[pinstallCalls.length - 1];
  check(
    '插件段-升级成功（result upgraded、previousVersion 0.1.0、暂存路径不变、读回 v2）',
    pinstall2Value !== null &&
      pinstall2Value.result === 'upgraded' &&
      pinstall2Value.previousVersion === '0.1.0' &&
      pinstall2Value.version === '0.2.0' &&
      pinstall2CliShape?.tarPath === pinstallCliShape?.tarPath &&
      JSON.parse(readFileSync(pinstallLandedPkg(PINSTALL_PLUGIN), 'utf8')).version === '0.2.0',
  );

  // 同版本重装：通道重跑、终态收敛（reinstalled + idempotent）
  const pinstall3 = await market.installExtension({
    dshHome: pinstallHome,
    serverUrl: pinstallServerUrl,
    name: PINSTALL_PLUGIN,
    cliPath: '<fake-m2d-cli>',
    execAdd: pinstallExecAdd('full'),
  });
  const pinstall3Value = pinstall3?.ok === true ? pinstall3.value : null;
  check(
    '插件段-同版本重装幂等（result reinstalled、idempotent true、本机版本与目录一致）',
    pinstall3Value !== null &&
      pinstall3Value.result === 'reinstalled' &&
      pinstall3Value.idempotent === true &&
      pinstall3Value.previousVersion === '0.2.0' &&
      JSON.parse(readFileSync(pinstallLandedPkg(PINSTALL_PLUGIN), 'utf8')).version === '0.2.0',
  );

  // CLI 失败分支：诚实失败透出（退出码 + stderr 尾部）、本机版本保持
  const pinstallFail = await market.installExtension({
    dshHome: pinstallHome,
    serverUrl: pinstallServerUrl,
    name: PINSTALL_PLUGIN,
    cliPath: '<fake-m2d-cli>',
    execAdd: pinstallExecAdd('fail'),
  });
  check(
    '插件段-CLI 失败诚实透出（退出码与诊断文案透出、本机版本保持 v2）',
    pinstallFail?.ok === false &&
      typeof pinstallFail.message === 'string' &&
      pinstallFail.message.includes('退出码 1') &&
      JSON.parse(readFileSync(pinstallLandedPkg(PINSTALL_PLUGIN), 'utf8')).version === '0.2.0',
  );

  // 落位不符分支：CLI 报成功但未落位 → 读回核验诚实失败（干净 home：无先前落位可依赖）
  const pinstallNoopHome = mkdtempSync(join(tmpdir(), 'ent-ext-m2d-noop-'));
  try {
    const pinstallNoop = await market.installExtension({
      dshHome: pinstallNoopHome,
      serverUrl: pinstallServerUrl,
      name: PINSTALL_PLUGIN,
      cliPath: '<fake-m2d-cli>',
      execAdd: pinstallExecAdd('noop'),
    });
    check(
      '插件段-CLI 报成功未落位 → 读回核验诚实失败（实际未落位）',
      pinstallNoop?.ok === false &&
        typeof pinstallNoop.message === 'string' &&
        pinstallNoop.message.includes('实际 未落位'),
    );
  } finally {
    rmSync(pinstallNoopHome, { recursive: true, force: true });
  }

  // ── S. 面板段（收尾增量：locale 双语键面 + 产物接线 + builder 发行物 stamp + 详情域真 server）──
  // GUI 交互行为由真机走查覆盖（市场面板增量先例）；本段钉死可自动化契约四面：双语键集合一致
  //（zh/en panel 段双向 + 值非空 + meta 双语在场）、构建产物 locale 接线（inject 字面量 /
  // 注册调用 / 双语文案内联样例 / 冠名 load id）、builder 发行物接线（presets 双包就位 +
  // insert 块 stamp 与两包 package.json version 动态一致——契约值动态取值纪律，防升级漏改）、
  // 详情域真 server 网络（describeMarketEntry published 过滤与输出键集合 × decorateEntryDetail
  // 本机三态矩阵：市场标记可升级 / 本机自建碰撞 / fresh 未装 + 插件包版本读回）。
  const panelRepoRoot = join(import.meta.dirname, '..', '..', '..');
  const panelPkgDir = join(panelRepoRoot, 'packages', 'enterprise-plugins', 'market-panel');

  // (a) 双语键面：zh/en panel 段键集合双向一致 + 值全为非空字符串 + meta 双语描述在场
  const panelZhDict = JSON.parse(readFileSync(join(panelPkgDir, 'locale', 'zh.json'), 'utf8')) as {
    meta?: Record<string, unknown>;
    panel?: Record<string, unknown>;
  };
  const panelEnDict = JSON.parse(readFileSync(join(panelPkgDir, 'locale', 'en.json'), 'utf8')) as {
    meta?: Record<string, unknown>;
    panel?: Record<string, unknown>;
  };
  const panelZhKeys = Object.keys(panelZhDict.panel ?? {});
  const panelEnKeys = Object.keys(panelEnDict.panel ?? {});
  check(
    '面板段-双语键集合双向一致（zh/en panel 段）',
    panelZhKeys.length > 0 &&
      panelZhKeys.every((k) => panelEnKeys.includes(k)) &&
      panelEnKeys.every((k) => panelZhKeys.includes(k)),
  );
  const panelDictValuesOk = (dict: { panel?: Record<string, unknown> }) =>
    Object.values(dict.panel ?? {}).every((v) => typeof v === 'string' && v.length > 0);
  check(
    '面板段-字典值全为非空字符串（zh/en）',
    panelDictValuesOk(panelZhDict) && panelDictValuesOk(panelEnDict),
  );
  const panelMetaOk = (dict: { meta?: Record<string, unknown> }) =>
    ['title', 'description'].every(
      (k) => typeof dict.meta?.[k] === 'string' && (dict.meta?.[k] as string).length > 0,
    );
  check(
    '面板段-meta 双语描述在场（title/description zh/en 非空）',
    panelMetaOk(panelZhDict) && panelMetaOk(panelEnDict),
  );

  // (b) 构建产物 locale 接线：inject 字面量 + 注册调用 + 冠名 load id + 双语文案内联样例
  //（字典经 esbuild JSON import 内联进产物——charset utf8 保持原文，样例断言按原文命中）
  const panelClientSource = readFileSync(join(panelPkgDir, 'lib', 'client.js'), 'utf8');
  check(
    '面板段-产物 locale 接线（locale inject 字面量 + register 调用 + 冠名 load id）',
    panelClientSource.includes('"locale"') &&
      panelClientSource.includes('locale.register(') &&
      panelClientSource.includes("'@local/market-panel'"),
  );
  const panelZhLoading = panelZhDict.panel?.loading;
  const panelEnLoading = panelEnDict.panel?.loading;
  check(
    '面板段-产物内联双语文案（zh/en 样例原文在场）',
    typeof panelZhLoading === 'string' &&
      typeof panelEnLoading === 'string' &&
      panelClientSource.includes(panelZhLoading) &&
      panelClientSource.includes(panelEnLoading),
  );

  // (c) builder 发行物接线：真实 pluginsDir 枚举 + trim 占位解析（verify:artifact-sync 同款调用形态）
  marketPanelBuildDir = mkdtempSync(join(tmpdir(), 'ent-ext-m3e-build-'));
  const panelTrim = resolveTrimPlaceholders(
    JSON.parse(
      readFileSync(
        join(panelRepoRoot, 'packages', 'server', 'config', 'trim-profile.json'),
        'utf8',
      ),
    ),
    { SERVER_URL: browseServerUrl },
  );
  buildArtifact(
    marketPanelBuildDir,
    panelTrim,
    { artifactId: 'verify-ext-panel', version: '0.0.0-panel', desktopVersion: undefined },
    { pluginsDir: join(panelRepoRoot, 'packages', 'enterprise-plugins') },
  );
  const panelPatchYml = readFileSync(
    join(marketPanelBuildDir, 'profiles', 'desktop', 'cordis.patch.yml'),
    'utf8',
  );
  const marketPanelPkg = JSON.parse(readFileSync(join(panelPkgDir, 'package.json'), 'utf8')) as {
    version?: string;
  };
  const extMarketPkg = JSON.parse(
    readFileSync(
      join(panelRepoRoot, 'packages', 'enterprise-plugins', 'extension-market', 'package.json'),
      'utf8',
    ),
  ) as { version?: string };
  check(
    '面板段-发行物 presets 双包就位（market-panel client 半 + locale 双文件 + extension-market）',
    existsSync(
      join(marketPanelBuildDir, 'profiles', 'web', 'presets', 'market-panel', 'lib', 'client.js'),
    ) &&
      existsSync(
        join(
          marketPanelBuildDir,
          'profiles',
          'web',
          'presets',
          'market-panel',
          'locale',
          'zh.json',
        ),
      ) &&
      existsSync(
        join(
          marketPanelBuildDir,
          'profiles',
          'web',
          'presets',
          'market-panel',
          'locale',
          'en.json',
        ),
      ) &&
      existsSync(
        join(
          marketPanelBuildDir,
          'profiles',
          'web',
          'presets',
          'extension-market',
          'lib',
          'index.js',
        ),
      ),
  );
  check(
    `面板段-insert 块 stamp 动态一致（plugin:market-panel@${marketPanelPkg.version ?? ''} / plugin:extension-market@${extMarketPkg.version ?? ''}）`,
    typeof marketPanelPkg.version === 'string' &&
      typeof extMarketPkg.version === 'string' &&
      panelPatchYml.includes(`plugin:market-panel@${marketPanelPkg.version}`) &&
      panelPatchYml.includes(`plugin:extension-market@${extMarketPkg.version}`) &&
      panelPatchYml.includes(`name: '@local/market-panel'`) &&
      panelPatchYml.includes('id: market-panel-ent'),
  );

  // (d) 详情域真 server 网络（单测不发网络、网络面归本脚本；复用 R 段真实监听——匿名零凭据）
  marketPanelFixtureRoot = mkdtempSync(join(tmpdir(), 'ent-ext-m3e-'));
  const panelHome = marketPanelFixtureRoot; // 夹具根即假 DSH_HOME（skills/ 与 profiles/ 在其下）
  const panelSeedSkillDir = join(panelHome, 'seed', PANEL_SKILL);
  mkdirSync(panelSeedSkillDir, { recursive: true });
  writeFileSync(
    join(panelSeedSkillDir, 'SKILL.md'),
    `---\nname: ${PANEL_SKILL}\ndescription: 面板段技能描述\n---\n\n# ${PANEL_SKILL}\n\n面板段内容 v1\n`,
    'utf8',
  );
  const panelSkill1 = await postSubmit(
    extSubmitToken,
    { type: 'skill', name: PANEL_SKILL, origin: 'original', description: '面板段技能描述' },
    marketPack.packSkillDir(panelSeedSkillDir).tarBuffer,
  );
  writeFileSync(
    join(panelSeedSkillDir, 'SKILL.md'),
    `---\nname: ${PANEL_SKILL}\ndescription: 面板段技能描述\n---\n\n# ${PANEL_SKILL}\n\n面板段内容 v2\n`,
    'utf8',
  );
  const panelSkill2 = await postSubmit(
    extSubmitToken,
    { type: 'skill', name: PANEL_SKILL, origin: 'original', description: '面板段技能描述' },
    marketPack.packSkillDir(panelSeedSkillDir).tarBuffer,
  );
  check(
    '面板段-种子技能两版本提交即发布（序号 1/2）',
    panelSkill1.status === 200 &&
      panelSkill1.body.status === 'published' &&
      panelSkill1.body.version === '1' &&
      panelSkill2.status === 200 &&
      panelSkill2.body.status === 'published' &&
      panelSkill2.body.version === '2',
  );
  const panelLocalSkillSeedDir = join(panelHome, 'seed', PANEL_SKILL_LOCAL);
  mkdirSync(panelLocalSkillSeedDir, { recursive: true });
  writeFileSync(
    join(panelLocalSkillSeedDir, 'SKILL.md'),
    `---\nname: ${PANEL_SKILL_LOCAL}\ndescription: 面板段本机自建技能\n---\n`,
    'utf8',
  );
  const panelSkillLocal = await postSubmit(
    extSubmitToken,
    { type: 'skill', name: PANEL_SKILL_LOCAL, origin: 'original' },
    marketPack.packSkillDir(panelLocalSkillSeedDir).tarBuffer,
  );
  const panelFreshSkillSeedDir = join(panelHome, 'seed', PANEL_SKILL_FRESH);
  mkdirSync(panelFreshSkillSeedDir, { recursive: true });
  writeFileSync(
    join(panelFreshSkillSeedDir, 'SKILL.md'),
    `---\nname: ${PANEL_SKILL_FRESH}\ndescription: 面板段未装技能\n---\n`,
    'utf8',
  );
  const panelSkillFresh = await postSubmit(
    extSubmitToken,
    { type: 'skill', name: PANEL_SKILL_FRESH, origin: 'original' },
    marketPack.packSkillDir(panelFreshSkillSeedDir).tarBuffer,
  );
  const panelPluginSeedDir = join(panelHome, 'seed', PANEL_PLUGIN);
  mkdirSync(panelPluginSeedDir, { recursive: true });
  writeFileSync(
    join(panelPluginSeedDir, 'package.json'),
    `${JSON.stringify(
      { name: PANEL_PLUGIN, version: '1.0.0', dsh: { bundle: { patch: './cordis.patch.yml' } } },
      null,
      2,
    )}\n`,
    'utf8',
  );
  writeFileSync(join(panelPluginSeedDir, 'cordis.patch.yml'), '- insert: []\n', 'utf8');
  const panelPlugin = await postSubmit(
    extSubmitToken,
    { type: 'plugin', name: PANEL_PLUGIN, version: '1.0.0', origin: 'original' },
    marketPack.packPluginSource(panelPluginSeedDir, []).tarBuffer,
  );
  const panelPluginPublish = await governAction(
    'publish',
    panelPlugin.body.id as string | undefined,
    '1.0.0',
    auth,
  );
  check(
    '面板段-种子发布（技能三件即发布 + 插件 draft → published）',
    panelSkillLocal.status === 200 &&
      panelSkillLocal.body.status === 'published' &&
      panelSkillFresh.status === 200 &&
      panelSkillFresh.body.status === 'published' &&
      panelPlugin.status === 200 &&
      panelPluginPublish.status === 200,
  );

  // 本机安装态（假 DSH_HOME）：技能 A 市场标记 v1（落后目录 v2）；技能 B 本机自建同名无标记；
  // 技能 C 无本机目录；插件本机包 v0.9.0（落后目录 v1.0.0）
  const panelHomeSkillDir = join(panelHome, 'skills', PANEL_SKILL);
  mkdirSync(panelHomeSkillDir, { recursive: true });
  writeFileSync(
    join(panelHomeSkillDir, 'SKILL.md'),
    `---\nname: ${PANEL_SKILL}\ndescription: 本机安装态技能\n---\n`,
    'utf8',
  );
  writeFileSync(
    join(panelHomeSkillDir, '.market-install.json'),
    JSON.stringify({
      entryId: typeof panelSkill1.body.id === 'string' ? panelSkill1.body.id : uuidv7(),
      version: '1',
    }),
    'utf8',
  );
  const panelHomeLocalSkillDir = join(panelHome, 'skills', PANEL_SKILL_LOCAL);
  mkdirSync(panelHomeLocalSkillDir, { recursive: true });
  writeFileSync(
    join(panelHomeLocalSkillDir, 'SKILL.md'),
    `---\nname: ${PANEL_SKILL_LOCAL}\ndescription: 本机自建技能\n---\n`,
    'utf8',
  );
  const panelHomePluginPkg = join(panelHome, 'profiles', 'desktop', 'node_modules', PANEL_PLUGIN);
  mkdirSync(panelHomePluginPkg, { recursive: true });
  writeFileSync(
    join(panelHomePluginPkg, 'package.json'),
    JSON.stringify({ name: PANEL_PLUGIN, version: '0.9.0' }),
    'utf8',
  );

  // 详情三态 + 插件态（匿名真实 HTTP 往返——面板详情通道同款消费面）
  const panelDetailUpgradable = await market.describeMarketEntry({
    dshHome: panelHome,
    serverUrl: browseServerUrl,
    id: panelSkill1.body.id as string | undefined,
  });
  const panelDetailUpValue =
    panelDetailUpgradable?.ok === true ? panelDetailUpgradable.value : null;
  check(
    '面板段-详情域技能可升级态（installed v1 / latest v2 + collision market priorVersion 1 + published 链两行）',
    panelDetailUpValue !== null &&
      panelDetailUpValue.installed === true &&
      panelDetailUpValue.installedVersion === '1' &&
      panelDetailUpValue.latestVersion === '2' &&
      panelDetailUpValue.upgradable === true &&
      panelDetailUpValue.collision?.kind === 'market' &&
      panelDetailUpValue.collision.priorVersion === '1' &&
      panelDetailUpValue.entry.versions.length === 2 &&
      panelDetailUpValue.entry.versions.every((v: { status?: string }) => v.status === 'published'),
  );
  check(
    '面板段-详情域输出键集合（value 六键 + entry 展示字段省略语义：description 在场、displayName 缺席）',
    panelDetailUpValue !== null &&
      JSON.stringify(Object.keys(panelDetailUpValue).sort()) ===
        JSON.stringify([
          'collision',
          'entry',
          'installed',
          'installedVersion',
          'latestVersion',
          'upgradable',
        ]) &&
      JSON.stringify(Object.keys(panelDetailUpValue.entry).sort()) ===
        JSON.stringify(['description', 'id', 'name', 'type', 'versions']),
  );
  const panelDetailLocal = await market.describeMarketEntry({
    dshHome: panelHome,
    serverUrl: browseServerUrl,
    id: panelSkillLocal.body.id as string | undefined,
  });
  const panelDetailLocalValue = panelDetailLocal?.ok === true ? panelDetailLocal.value : null;
  check(
    '面板段-详情域本机自建碰撞态（未安装 + collision local + 无 installedVersion/upgradable 键）',
    panelDetailLocalValue !== null &&
      panelDetailLocalValue.installed === false &&
      panelDetailLocalValue.collision?.kind === 'local' &&
      !('installedVersion' in panelDetailLocalValue) &&
      !('upgradable' in panelDetailLocalValue) &&
      JSON.stringify(Object.keys(panelDetailLocalValue).sort()) ===
        JSON.stringify(['collision', 'entry', 'installed', 'latestVersion']),
  );
  const panelDetailFresh = await market.describeMarketEntry({
    dshHome: panelHome,
    serverUrl: browseServerUrl,
    id: panelSkillFresh.body.id as string | undefined,
  });
  check(
    '面板段-详情域 fresh 未装态（未安装 + collision fresh）',
    panelDetailFresh?.ok === true &&
      panelDetailFresh.value.installed === false &&
      panelDetailFresh.value.collision?.kind === 'fresh',
  );
  const panelDetailPlugin = await market.describeMarketEntry({
    dshHome: panelHome,
    serverUrl: browseServerUrl,
    id: panelPlugin.body.id as string | undefined,
  });
  const panelDetailPluginValue = panelDetailPlugin?.ok === true ? panelDetailPlugin.value : null;
  check(
    '面板段-详情域插件态（installedVersion 读回本机包 v0.9.0 / latest v1.0.0 → upgradable + collision 恒 null + 描述缺席省略键）',
    panelDetailPluginValue !== null &&
      panelDetailPluginValue.installed === true &&
      panelDetailPluginValue.installedVersion === '0.9.0' &&
      panelDetailPluginValue.latestVersion === '1.0.0' &&
      panelDetailPluginValue.upgradable === true &&
      panelDetailPluginValue.collision === null &&
      JSON.stringify(Object.keys(panelDetailPluginValue.entry).sort()) ===
        JSON.stringify(['id', 'name', 'type', 'versions']) &&
      panelDetailPluginValue.entry.versions.length === 1,
  );
} finally {
  // ── 清理（共享开发库精确还原；失败仅告警不掩盖主流程原始错误）──
  try {
    await cleanupTestData();
    // 测试账号（sessions 先删——外键；submit_credentials 随账号级联删除）
    const testAccountRows = await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(eq(accounts.username, USER));
    if (testAccountRows.length > 0) {
      await db.delete(sessions).where(
        inArray(
          sessions.accountId,
          testAccountRows.map((a) => a.id),
        ),
      );
      await db.delete(accounts).where(
        inArray(
          accounts.id,
          testAccountRows.map((a) => a.id),
        ),
      );
    }
    // admin 铸造行回收：快照外 = 本运行铸造（admin 为共享真账号，不属于测试数据）
    if (adminId) {
      const nowCreds = await db
        .select({ id: submitCredentials.id })
        .from(submitCredentials)
        .where(eq(submitCredentials.accountId, adminId));
      const leakedIds = nowCreds.filter((c) => !prevAdminCredIds.has(c.id)).map((c) => c.id);
      if (leakedIds.length > 0) {
        await db.delete(submitCredentials).where(inArray(submitCredentials.id, leakedIds));
        console.log(`admin 铸造行清理：回收 ${leakedIds.length} 行`);
      }
    }
    // wire-format 段 tmp 夹具（其 DB 行与 bundle 文件已随上方按后缀清理一并覆盖）
    if (marketFixtureRoot) rmSync(marketFixtureRoot, { recursive: true, force: true });
    // 插件分支段 tmp 夹具（桌面 node_modules 发现面；DB 行同随后缀清理覆盖）
    if (marketPluginFixtureRoot) rmSync(marketPluginFixtureRoot, { recursive: true, force: true });
    // 消费浏览段 tmp 夹具（假 DSH_HOME + 种子目录；DB 行同随后缀清理覆盖）
    if (marketBrowseFixtureRoot) rmSync(marketBrowseFixtureRoot, { recursive: true, force: true });
    // 技能安装段 tmp 夹具（假 DSH_HOME + 本机自建目录 + 安装落位面；DB 行同随后缀清理覆盖）
    if (marketInstallFixtureRoot)
      rmSync(marketInstallFixtureRoot, { recursive: true, force: true });
    // 插件安装段 tmp 夹具（假 DSH_HOME + CLI 假执行器 bundled 落位面 + .market-cache 暂存；DB 行同随后缀清理覆盖）
    if (marketPluginInstallFixtureRoot)
      rmSync(marketPluginInstallFixtureRoot, { recursive: true, force: true });
    // 面板段 tmp 夹具（假 DSH_HOME 详情装饰三态面；DB 行同随后缀清理覆盖）
    if (marketPanelFixtureRoot) rmSync(marketPanelFixtureRoot, { recursive: true, force: true });
    // 面板段 builder 断言临时构建目录（buildArtifact 产物，纯本地无 DB 行）
    if (marketPanelBuildDir) rmSync(marketPanelBuildDir, { recursive: true, force: true });
  } catch (err) {
    console.error(
      `注意：extension-market 测试数据清理失败，需人工按 name like %${SUFFIX}%/%${SUFFIX_WIRE}%/%${SUFFIX_PLUGIN}%/%${SUFFIX_GOV}%/%${SUFFIX_ADMIN}%/%${SUFFIX_BROWSE}%/%${SUFFIX_INSTALL}%/%${SUFFIX_PLUGIN_INSTALL}%/%${SUFFIX_PANEL}% 收尾。`,
      err,
    );
  }
  await app
    .close()
    .catch((err) => console.error('app.close 异常（忽略，不掩盖主流程错误）：', err));
}

// 清理断言（主流程无异常到达时执行；异常路径清理已由 finally 兜底，随后直接以错误退出）
const residueEntries = await db
  .select({ id: extensions.id })
  .from(extensions)
  .where(testEntryNameLike());
check(
  `测后清理-测试条目清零（无 %${SUFFIX}%/%${SUFFIX_WIRE}%/%${SUFFIX_PLUGIN}%/%${SUFFIX_GOV}%/%${SUFFIX_ADMIN}%/%${SUFFIX_BROWSE}%/%${SUFFIX_INSTALL}%/%${SUFFIX_PLUGIN_INSTALL}%/%${SUFFIX_PANEL}% 残留）`,
  residueEntries.length === 0,
);
const residueVersions = await db
  .select({ id: extensionVersions.id })
  .from(extensionVersions)
  .where(
    inArray(
      extensionVersions.extensionId,
      db.select({ id: extensions.id }).from(extensions).where(testEntryNameLike()),
    ),
  );
check(
  `测后清理-测试版本行清零（无 %${SUFFIX}%/%${SUFFIX_WIRE}%/%${SUFFIX_PLUGIN}%/%${SUFFIX_GOV}%/%${SUFFIX_ADMIN}%/%${SUFFIX_BROWSE}%/%${SUFFIX_INSTALL}%/%${SUFFIX_PLUGIN_INSTALL}%/%${SUFFIX_PANEL}% 残留）`,
  residueVersions.length === 0,
);

const pass = results.filter((r) => r.startsWith('PASS')).length;
const fail = results.filter((r) => r.startsWith('FAIL')).length;
console.log(`\nPASS ${pass} / FAIL ${fail}`);
console.log(process.exitCode ? '\n存在失败项' : '\n全部通过');
// 显式退出：pg 池与 app 句柄不再阻碍进程收尾（stdout 先冲刷防截断）
await new Promise<void>((resolve) => process.stdout.write('', () => resolve()));
process.exit(process.exitCode ?? 0);
