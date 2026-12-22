// KB 全链验收脚本（KB 服务的测试与验收要求；循既有 verify 脚本先例：真实 PG + Fastify app.inject + finally 清理）
// 流程：A 装载真实测试库 → B admin 注册 → C 授权 → D entitlement → E KCT 铸造 → F 消费链 →
//       G 中文检索质量抽样 → I 负路径（先于 H，使 denied 审计先行落库）→ H 审计核对 →
//       K 授权实时性 + 凭据治理（先于 J，用户仍启用才可再铸造）→ J KCT 生命周期 →
//       K 后 T 按篇写与快照 → U 投稿收件 → V 审核合入 → W admin 只读（V 与 J 之间）→ J 禁用 user → M admin 上传装载 → N 拒绝二次整包 → O 上传安全失败 → P 注销链 → Q KCT 查询 → R 审计 username →
//       S 包超限（packageMaxBytes 测试注入，须放最后）→ L finally 清理
// 纪律：KCT 明文仅存变量不打印（凭据纪律）；vault 文件 data/vaults/obsidian-kb 保留（gitignored dev 数据）；
//       本脚本自建 vault（verify-kb-*）目录与 DB 行在 finally 逐个清理
// 用法：pnpm verify:kb（根）
import '../src/env.js';
import { createHash, randomBytes } from 'node:crypto';
import { readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { and, eq, inArray } from 'drizzle-orm';
import { uuidv7 } from '@dsh-enterprise/shared';
import { db } from '../src/db/index.js';
import {
  accounts,
  kbAuditEvents,
  kbContentSnapshots,
  kbCredentials,
  kbGovernanceEvents,
  kbGrants,
  kbSubmissions,
  kbVaults,
  sessions,
} from '../src/db/schema.js';
import { buildApp } from '../src/app.js';
import { sha256Hex } from '../src/auth/session.js';
import { copyVault } from '../src/kb/loader.js';
import { scanVault } from '../src/kb/scanner.js';
import { setPackageMaxBytesForTests, vaultDir, vaultRoot } from '../src/kb/store.js';
import { vaultExistsForBootstrap } from '../src/kb/vault-bootstrap.js';
import { applyMigrations } from './apply-migrations.js';
import { revisionsRoot } from '../src/kb/revision-store.js';
import { inboxRoot } from '../src/kb/inbox-store.js';
import { strToU8, zipSync } from 'fflate';

const results: string[] = [];
const check = (name: string, cond: boolean) => {
  results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}`);
  if (!cond) process.exitCode = 1;
};

const SOURCE_DIR = process.env.KB_VERIFY_SOURCE_DIR ?? ''; // 真实测试库目录；内容只进 DATA_DIR，不入库
const VAULT_ID = 'obsidian-kb';
const USER1 = 'verify-kb-user';
const USER2 = 'verify-kb-user2';
const USER3 = 'verify-kb-user3';
const SESSION_ID = 'verify-kb-s1';
const EXPIRED_TOKEN = 'verify-expired-token';
// 本脚本自建 vault（finally 逐个清 DB 行与目录；不动 work-kb / f2-test-vault 等既有 vault）
const VAULT_SAMPLE = 'verify-kb-sample'; // M 上传装载 + N 拒绝二次整包共用
const VAULT_NOMD = 'verify-kb-nomd';
const VAULT_SLIP = 'verify-kb-slip';
const VAULT_TOOBIG = 'verify-kb-toobig';
const VAULT_LIFE = 'verify-kb-life';
const VAULT_ARTICLE = 'verify-kb-article';
const NEW_VAULTS = [VAULT_SAMPLE, VAULT_NOMD, VAULT_SLIP, VAULT_TOOBIG, VAULT_LIFE, VAULT_ARTICLE];
const ARTICLE_DOC_A = 'article-a.md';
const ARTICLE_DOC_B = 'article-b.md';
const MD_ARTICLE_A = '# 按篇写-A\n\n验收按篇写入与快照：艾宾浩斯曲线。\n';
const MD_ARTICLE_B = '# 按篇写-B\n\n第二篇用于删除与恢复。\n';

// 递归取 assets/ 下第一个 png 的 vault 内相对路径（assets/<...>.png）
function findFirstPng(assetsDir: string): string | null {
  if (!statSync(assetsDir, { throwIfNoEntry: false })?.isDirectory()) return null;
  const walk = (dir: string, rel: string): string | null => {
    for (const name of readdirSync(dir)) {
      const abs = join(dir, name);
      const relPath = rel ? `${rel}/${name}` : name;
      if (statSync(abs).isDirectory()) {
        const found = walk(abs, relPath);
        if (found) return found;
      } else if (name.toLowerCase().endsWith('.png')) {
        return relPath;
      }
    }
    return null;
  };
  const found = walk(assetsDir, '');
  return found ? `assets/${found}` : null;
}

// ── admin 上传装载用例（上传装载一步到位）：fflate 现场打包合成脱敏中文样本 ──
// 样本覆盖：中文 md + H1 标题、子目录、png 附件字节、.obsidian/ 与 templates/ 排除目录
const MD_A =
  '# 能力-多模态质检\n\n多模态质检结合视觉模型与产线数据，支持实时缺陷检测与全链路溯源。\n';
const MD_B = '# 能力-边缘计算\n\n边缘计算节点支持离线推理与断网续传，数据回传可配置节奏。\n';
const MD_C = '# 知识库索引\n\n本知识库覆盖多模态质检与边缘计算两大能力域。\n';
const MD_LIFE = '# 注销链样例\n\n注销链端到端验证：上传装载、授权、铸造、消费、注销回落。\n';
// PNG 文件签名 + 合成字节（server 只计数与原样下发，不解析图片内容）
const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 1, 2, 3, 4,
]);

// 单层目录包裹形态（Windows 右键压缩文件夹默认形态）：验证 resolveVaultRoot 只下钻一层
const wrappedZip = zipSync({
  'kb-sample/00-索引.md': strToU8(MD_C),
  'kb-sample/01-能力/多模态质检.md': strToU8(MD_A),
  'kb-sample/01-能力/边缘计算.md': strToU8(MD_B),
  'kb-sample/assets/产线示意.png': PNG_BYTES,
  'kb-sample/.obsidian/workspace.json': strToU8('{}'),
  'kb-sample/templates/日报模板.md': strToU8('# 模板\n'),
});
// 裸内容形态（根层直接为 md 文件）：验证不下钻
const twoMdZip = zipSync({ '多模态质检.md': strToU8(MD_A), '边缘计算.md': strToU8(MD_B) });
const oneMdZip = zipSync({ '多模态质检.md': strToU8(MD_A) });
// 失败形态：仅附件（无 md）与 zip-slip（entry 名含 .. 段）
const noMdZip = zipSync({ '图.png': PNG_BYTES });
const slipZip = zipSync({ '../evil.md': strToU8('# evil\n') });
const lifeZip = zipSync({ '注销链样例.md': strToU8(MD_LIFE) });

// multipart payload 构造（Node 全局 FormData/Blob；light-my-request 原生转流并自动带 boundary）
function uploadForm(vaultId: string, displayName: string, zip: Uint8Array): FormData {
  const fd = new FormData();
  fd.append('vaultId', vaultId);
  fd.append('displayName', displayName);
  // 拷贝构造使类型收敛为 Uint8Array<ArrayBuffer>（fflate 声明为 ArrayBufferLike，不满足新版 BlobPart）
  fd.append('package', new Blob([new Uint8Array(zip)]), 'package.zip');
  return fd;
}

// 目录存在性（拒绝用例断言：不留半装载目录）
const dirExists = (p: string): boolean => !!statSync(p, { throwIfNoEntry: false })?.isDirectory();

await applyMigrations();
const app = await buildApp();
let adminId: string;
let user1Id = '';
let user2Id = '';
let user3Id = '';
let kctToken: string; // KCT 明文仅存变量，不打印不落盘（凭据纪律）
let adminKct = ''; // M 段 admin 铸的 KCT 明文（仅存变量，finally 按哈希清理）
let governKct = ''; // K 段治理用例 admin 铸的 KCT 明文（finally 按哈希清理，防止 revoked 行残留）

try {
  // A. 装载真实测试库（已有 obsidian-kb 时跳过整包上传）
  if (await vaultExistsForBootstrap(VAULT_ID)) {
    const scanned = dirExists(vaultDir(VAULT_ID))
      ? await scanVault(VAULT_ID)
      : { docs: [], assets: [] };
    console.log(
      `[A 装载] 跳过整包：${VAULT_ID} 已存在，md=${scanned.docs.length} asset=${scanned.assets.length} → ${vaultDir(VAULT_ID)}`,
    );
    check('A1 真实库已就位且有 md', scanned.docs.length > 0);
  } else {
    if (!SOURCE_DIR || !dirExists(SOURCE_DIR)) {
      throw new Error(
        '未找到知识库验收源目录。请设置 KB_VERIFY_SOURCE_DIR 指向一份含 markdown 的本地笔记库，或先在治理端装载 vault obsidian-kb。',
      );
    }
    const loaded = await copyVault(SOURCE_DIR, VAULT_ID);
    console.log(
      `[A 装载] md=${loaded.mdCount} asset=${loaded.assetCount} excluded=${loaded.excluded.length} 个目录 → ${vaultDir(VAULT_ID)}`,
    );
    check('A1 真实库装载成功且有 md', loaded.mdCount > 0);
  }
  // 库无 assets 图片（Obsidian 纯文本记忆库）：F5 走 SKIP 分支，此处不断言 assetCount

  // B. admin 登录 + vault 注册（含首次装载索引）
  const login = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username: process.env.ADMIN_USERNAME!, password: process.env.ADMIN_PASSWORD! },
  });
  check('B1 admin 登录 200', login.statusCode === 200);
  const adminToken: string = login.json().token;
  const auth = { authorization: `Bearer ${adminToken}` };
  adminId = (await app.inject({ method: 'GET', url: '/api/auth/me', headers: auth })).json().id;

  const reg = await app.inject({
    method: 'POST',
    url: '/api/kb/admin/vaults',
    headers: auth,
    payload: { vaultId: VAULT_ID, displayName: '企业知识库 obsidian-kb' },
  });
  check('B2 注册 vault 200 且 docCount>0', reg.statusCode === 200 && reg.json().docCount > 0);
  check(
    'B3 注册响应 vaultId=obsidian-kb',
    reg.statusCode === 200 && reg.json().vaultId === VAULT_ID,
  );
  console.log(
    `[B 注册] docCount=${reg.json().docCount} assetCount=${reg.json().assetCount} indexedAt=${reg.json().indexedAt}`,
  );

  // C. 测试账号 + 授权（全量替换 + 查询）
  const pwd1 = randomBytes(12).toString('base64url');
  const pwd2 = randomBytes(12).toString('base64url');
  const mk1 = await app.inject({
    method: 'POST',
    url: '/api/admin/accounts',
    headers: auth,
    payload: { username: USER1, password: pwd1, displayName: 'KB 验收用户', role: 'user' },
  });
  check('C1 建测试账号 verify-kb-user 200', mk1.statusCode === 200);
  user1Id = mk1.json().id;
  const mk2 = await app.inject({
    method: 'POST',
    url: '/api/admin/accounts',
    headers: auth,
    payload: { username: USER2, password: pwd2, displayName: 'KB 未授权用户', role: 'user' },
  });
  check('C2 建测试账号 verify-kb-user2 200', mk2.statusCode === 200);
  user2Id = mk2.json().id;

  const put = await app.inject({
    method: 'PUT',
    url: `/api/kb/admin/vaults/${VAULT_ID}/grants`,
    headers: auth,
    payload: {
      grants: [
        { accountId: adminId, canWrite: false },
        { accountId: user1Id, canWrite: true },
      ],
    },
  });
  check(
    'C3 grants 全量替换 200（admin+user）',
    put.statusCode === 200 && put.json().grants.length === 2,
  );
  const getGrants = await app.inject({
    method: 'GET',
    url: `/api/kb/admin/vaults/${VAULT_ID}/grants`,
    headers: auth,
  });
  check(
    'C4 grants 查询返回两条',
    getGrants.statusCode === 200 && getGrants.json().grants.length === 2,
  );
  const grantRows = (getGrants.json().grants ?? []) as { accountId: string; canWrite: boolean }[];
  check(
    'C5 grants canWrite：user1 可写、admin 仅可读',
    grantRows.find((g) => g.accountId === user1Id)?.canWrite === true &&
      grantRows.find((g) => g.accountId === adminId)?.canWrite === false,
  );

  // D. entitlement kb 字段装配
  const userLogin = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username: USER1, password: pwd1 },
  });
  check('D1 user 登录 200', userLogin.statusCode === 200);
  const userToken: string = userLogin.json().token;
  const ent = await app.inject({
    method: 'GET',
    url: '/api/entitlement',
    headers: { authorization: `Bearer ${userToken}` },
  });
  const kb = ent.json().kb;
  const obsVault = (kb?.toolPatch?.vaults ?? []).find(
    (v: { vaultId: string }) => v.vaultId === VAULT_ID,
  ) as { vaultId: string; canWrite?: boolean } | undefined;
  check(
    'D2 entitlement kb 三键且 toolPatch.vaults 含 obsidian-kb（user1 可写）',
    ent.statusCode === 200 &&
      kb !== null &&
      typeof kb.retrievalEndpoint === 'string' &&
      typeof kb.credentialRef === 'string' &&
      Array.isArray(kb.toolPatch?.vaults) &&
      obsVault !== undefined &&
      obsVault.canWrite === true,
  );
  check('D3 entitlement revision>0', ent.statusCode === 200 && ent.json().revision > 0);

  // E. KCT 铸造（Bearer EST；明文仅此一次，只打印 expiresAt/vaults）
  const mint = await app.inject({
    method: 'POST',
    url: '/api/kb/credentials',
    headers: { authorization: `Bearer ${userToken}` },
  });
  check(
    'E1 KCT 铸造 200 且返回 token/expiresAt/vaults',
    mint.statusCode === 200 && typeof mint.json().token === 'string',
  );
  kctToken = mint.json().token;
  console.log(
    `[E KCT] expiresAt=${mint.json().expiresAt} vaults=${(mint.json().vaults ?? []).map((v: { vaultId: string }) => v.vaultId).join(',')}`,
  );
  const kctAuth = { authorization: `Bearer ${kctToken}` };

  // F. 消费链（Bearer KCT）
  const vaults = await app.inject({ method: 'GET', url: '/api/kb/vaults', headers: kctAuth });
  const obsRow = (vaults.json().vaults ?? []).find(
    (v: { vaultId: string }) => v.vaultId === VAULT_ID,
  ) as { vaultId: string; canWrite?: boolean } | undefined;
  check(
    'F1 vaults 列表 200 含 obsidian-kb 且 canWrite=true',
    vaults.statusCode === 200 && obsRow !== undefined && obsRow.canWrite === true,
  );

  const tree = await app.inject({
    method: 'GET',
    url: `/api/kb/vaults/${VAULT_ID}/tree`,
    headers: kctAuth,
  });
  const treeNames: string[] = [];
  const walkTree = (nodes: { name: string; children?: unknown[] }[]): void => {
    for (const n of nodes) {
      treeNames.push(n.name);
      if (Array.isArray(n.children))
        walkTree(n.children as { name: string; children?: unknown[] }[]);
    }
  };
  if (Array.isArray(tree.json().tree)) walkTree(tree.json().tree);
  check(
    'F2 tree 200 含「10-Decisions」目录节点',
    tree.statusCode === 200 && treeNames.includes('10-Decisions'),
  );

  // 「越权审计」在目标文档 H1 标题与文件名双命中（TITLE+FILENAME 加成），首位稳定
  const search = await app.inject({
    method: 'GET',
    url: `/api/kb/vaults/${VAULT_ID}/search?q=${encodeURIComponent('越权审计')}`,
    headers: kctAuth,
  });
  const hits = (search.json().results ?? []) as {
    path: string;
    title: string;
    score: number;
    snippet: string;
    sha256: string;
    bytes: number;
  }[];
  check(
    'F3 search「越权审计」命中非空且首位为越权审计决策文档',
    search.statusCode === 200 && hits.length > 0 && hits[0]!.path.includes('越权审计'),
  );

  const docPath = hits[0]?.path ?? '';
  const docUrl = `/api/kb/vaults/${VAULT_ID}/docs/${docPath.split('/').map(encodeURIComponent).join('/')}`;
  const docRes = await app.inject({
    method: 'GET',
    url: docUrl,
    headers: { ...kctAuth, 'x-dsh-session-id': SESSION_ID },
  });
  const localBuf = docPath
    ? readFileSync(join(vaultDir(VAULT_ID), ...docPath.split('/')))
    : Buffer.alloc(0);
  const localHash = createHash('sha256').update(localBuf).digest('hex');
  check(
    'F4 docs 读取 200，sha256 与本地重算一致且 bytes/content 非空',
    docRes.statusCode === 200 &&
      docRes.json().sha256 === localHash &&
      docRes.json().bytes === localBuf.length &&
      docRes.json().bytes > 0 &&
      String(docRes.json().content ?? '').length > 0,
  );

  const assetRel = findFirstPng(join(vaultRoot(), VAULT_ID, 'assets'));
  let assetAccessed = false; // H1 审计覆盖断言依据：无附件库（纯文本记忆库）无 asset 事件
  if (assetRel === null) {
    results.push('SKIP  F5 assets 下未找到 png（跳过附件下发断言）');
  } else {
    const assetRes = await app.inject({
      method: 'GET',
      url: `/api/kb/vaults/${VAULT_ID}/assets/${assetRel.split('/').map(encodeURIComponent).join('/')}`,
      headers: kctAuth,
    });
    const assetBuf = readFileSync(join(vaultDir(VAULT_ID), ...assetRel.split('/')));
    check(
      'F5 assets 200 且 content-type=image/png 且字节一致',
      assetRes.statusCode === 200 &&
        assetRes.headers['content-type'] === 'image/png' &&
        Buffer.compare(Buffer.from(assetRes.rawPayload), assetBuf) === 0,
    );
    console.log(`[F 附件] ${assetRel} bytes=${assetBuf.length}`);
    assetAccessed = true;
  }

  // G. 中文检索质量抽样（打印供人工评估；硬断言仅命中非空）
  console.log('\n── G. 中文检索质量抽样（各词前 3 命中）──');
  for (const q of ['越权审计', '知识库', '跨项目', '产品官', 'WB-Dev', 'Cursor']) {
    const r = await app.inject({
      method: 'GET',
      url: `/api/kb/vaults/${VAULT_ID}/search?q=${encodeURIComponent(q)}&limit=3`,
      headers: kctAuth,
    });
    const top = (r.json().results ?? []) as {
      path: string;
      title: string;
      score: number;
      snippet: string;
    }[];
    check(`G 采样「${q}」命中非空`, r.statusCode === 200 && top.length > 0);
    console.log(`  q=${q}（${top.length} 条）`);
    for (const h of top) {
      console.log(`    - ${h.path}｜${h.title}｜score=${h.score}｜${h.snippet.slice(0, 60)}`);
    }
  }

  // I. 负路径（先于 H：denied 审计事件需先行落库）
  const user2Login = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username: USER2, password: pwd2 },
  });
  const user2Token: string = user2Login.json().token;
  const mint2 = user2Token
    ? await app.inject({
        method: 'POST',
        url: '/api/kb/credentials',
        headers: { authorization: `Bearer ${user2Token}` },
      })
    : null;
  check(
    'I1 无授权账号铸造 200 且 vaults 为空',
    !!mint2 && mint2.statusCode === 200 && (mint2.json().vaults ?? []).length === 0,
  );
  const ent2 = await app.inject({
    method: 'GET',
    url: '/api/entitlement',
    headers: { authorization: `Bearer ${user2Token}` },
  });
  check(
    'I1b user2 entitlement kb 恒在且 vaults 为空',
    ent2.statusCode === 200 &&
      ent2.json().kb !== null &&
      Array.isArray(ent2.json().kb.toolPatch?.vaults) &&
      ent2.json().kb.toolPatch.vaults.length === 0,
  );

  const otherVault = await app.inject({
    method: 'GET',
    url: '/api/kb/vaults/other-v/tree',
    headers: kctAuth,
  });
  check(
    'I2 授权集外 vault 403 vault_not_authorized',
    otherVault.statusCode === 403 && otherVault.json().error === 'vault_not_authorized',
  );

  const travSlash = await app.inject({
    method: 'GET',
    url: `/api/kb/vaults/${VAULT_ID}/docs/..%2F..%2F.env`,
    headers: kctAuth,
  });
  check(
    'I3 docs 路径穿越（URL 编码 ../）400 invalid_path',
    travSlash.statusCode === 400 && travSlash.json().error === 'invalid_path',
  );
  const travBackslash = await app.inject({
    method: 'GET',
    url: `/api/kb/vaults/${VAULT_ID}/docs/..%5C..%5Cx`,
    headers: kctAuth,
  });
  check(
    'I4 docs 路径穿越（URL 编码 ..\\）400 invalid_path',
    travBackslash.statusCode === 400 && travBackslash.json().error === 'invalid_path',
  );

  const fakeKct = await app.inject({
    method: 'GET',
    url: '/api/kb/vaults',
    headers: { authorization: 'Bearer not-a-real-kct' },
  });
  check('I5 伪 KCT 401', fakeKct.statusCode === 401);

  // H. 审计核对（accountId=user 过滤；无正文列；read 事件会话 ID 与指纹匹配）
  const auditRes = await app.inject({
    method: 'GET',
    url: `/api/kb/admin/audit?accountId=${user1Id}&limit=200`,
    headers: auth,
  });
  const events = (auditRes.json().events ?? []) as Record<string, unknown>[];
  const actions = new Set(events.map((e) => e.action));
  // asset 覆盖仅在有附件访问时断言（纯文本库 F5 SKIP → 无 asset 事件，非缺陷）
  check(
    'H1 审计覆盖 list/read/search（+asset 若有附件访问）',
    ['list', 'read', 'search'].every((a) => actions.has(a)) &&
      (!assetAccessed || actions.has('asset')),
  );
  check('H2 denied 审计事件出现', actions.has('denied'));
  const readEv = events.find((e) => e.action === 'read' && e.sessionId === SESSION_ID);
  check(
    'H3 read 事件 sessionId=verify-kb-s1 且 targetSha256 匹配',
    !!readEv && readEv.targetSha256 === localHash,
  );
  check(
    'H4 审计事件无正文列（不复制文档内容）',
    events.every((e) => !('content' in e) && !('body' in e)),
  );
  const searchEv = events.find((e) => e.action === 'search');
  check('H5 search 事件 query 列记录检索词', !!searchEv && typeof searchEv.query === 'string');
  console.log(
    `[H 审计] accountId=${user1Id} 共 ${events.length} 条（actions: ${[...actions].join(',')}）`,
  );

  // K. 授权实时性 + 凭据治理（先于 J：用户仍启用，才可再铸造）：
  //   认证/授权分离——移除授权 → 仍可铸造但 vaults 空 + 旧 KCT 即时收紧（403 denied）；
  //   恢复授权 → 旧 KCT 立即可用（无需重跑 start）；admin 作废凭据 → 消费端即时 401
  const putAdminOnly = await app.inject({
    method: 'PUT',
    url: `/api/kb/admin/vaults/${VAULT_ID}/grants`,
    headers: auth,
    payload: { grants: [{ accountId: adminId, canWrite: false }] },
  });
  check('K1 移除 user 授权（grants 只留 admin）200', putAdminOnly.statusCode === 200);
  const reMint = await app.inject({
    method: 'POST',
    url: '/api/kb/credentials',
    headers: { authorization: `Bearer ${userToken}` },
  });
  check(
    'K2 授权移除后仍可铸造 200',
    reMint.statusCode === 200 && (reMint.json().vaults ?? []).length === 0,
  );
  const revokedList = await app.inject({ method: 'GET', url: '/api/kb/vaults', headers: kctAuth });
  check(
    'K3 撤权即时生效：旧 KCT 列表缩空（授权面实时）',
    revokedList.statusCode === 200 && (revokedList.json().vaults ?? []).length === 0,
  );
  const revokedRead = await app.inject({
    method: 'GET',
    url: `/api/kb/vaults/${VAULT_ID}/search?q=${encodeURIComponent('质检')}`,
    headers: kctAuth,
  });
  check(
    'K4 撤权即时生效：旧 KCT 访问 403 vault_not_authorized',
    revokedRead.statusCode === 403 && revokedRead.json().error === 'vault_not_authorized',
  );
  const restorePut = await app.inject({
    method: 'PUT',
    url: `/api/kb/admin/vaults/${VAULT_ID}/grants`,
    headers: auth,
    payload: {
      grants: [
        { accountId: adminId, canWrite: false },
        { accountId: user1Id, canWrite: true },
      ],
    },
  });
  check('K5 恢复授权（grants 加回 user）200', restorePut.statusCode === 200);
  const restoreRead = await app.inject({
    method: 'GET',
    url: `/api/kb/vaults/${VAULT_ID}/search?q=${encodeURIComponent('质检')}`,
    headers: kctAuth,
  });
  check('K6 放宽即时生效：旧 KCT 立即可用（无需重跑 start）', restoreRead.statusCode === 200);

  // 凭据治理闭环：admin 铸 KCT → 按查询定位 id → 作废 → 消费端即时 401；幂等 + 不存在 404
  // （governKct 独立变量：作废后 DB 行仍在，finally 按哈希清理，不在 admin 名下残留 revoked 行）
  const governMint = await app.inject({
    method: 'POST',
    url: '/api/kb/credentials',
    headers: auth,
  });
  check('K7 admin 铸 KCT 200', governMint.statusCode === 200);
  governKct = governMint.json().token;
  const credList = await app.inject({
    method: 'GET',
    url: `/api/kb/admin/credentials?accountId=${adminId}`,
    headers: auth,
  });
  const latest = (credList.json().credentials ?? [])[0];
  check(
    'K8 凭据查询可见最新铸造行（createdAt desc 首行）',
    credList.statusCode === 200 && !!latest,
  );
  const revoke1 = await app.inject({
    method: 'DELETE',
    url: `/api/kb/admin/credentials/${latest.id}`,
    headers: auth,
  });
  check(
    'K9 作废凭据 200 revoked=true',
    revoke1.statusCode === 200 && revoke1.json().revoked === true,
  );
  const afterRevoke = await app.inject({
    method: 'GET',
    url: '/api/kb/vaults',
    headers: { authorization: `Bearer ${governKct}` },
  });
  check('K10 作废后 KCT 立即 401（下一请求即断）', afterRevoke.statusCode === 401);
  const revokeAgain = await app.inject({
    method: 'DELETE',
    url: `/api/kb/admin/credentials/${latest.id}`,
    headers: auth,
  });
  check('K11 重复作废幂等 200', revokeAgain.statusCode === 200);
  const revokeMissing = await app.inject({
    method: 'DELETE',
    url: `/api/kb/admin/credentials/${uuidv7()}`,
    headers: auth,
  });
  check('K12 作废不存在凭据 404', revokeMissing.statusCode === 404);
  console.log('[K 授权实时性+凭据治理] 撤权/放宽/作废全链即时生效');

  // ── T. 按篇写与快照（须在 J 禁用 user 之前执行）──
  const articleZip = zipSync({
    '索引.md': strToU8('# 索引\n\n按篇写验收库。\n'),
  });
  const artUp = await app.inject({
    method: 'POST',
    url: '/api/kb/admin/vaults/upload',
    headers: auth,
    payload: uploadForm(VAULT_ARTICLE, '按篇写验收', articleZip),
  });
  check('T1 上传按篇写验收库 200', artUp.statusCode === 200);
  const artGrants = await app.inject({
    method: 'PUT',
    url: `/api/kb/admin/vaults/${VAULT_ARTICLE}/grants`,
    headers: auth,
    payload: { grants: [{ accountId: user1Id, canWrite: false }] },
  });
  check('T1b article grants 200', artGrants.statusCode === 200);
  const putA = await app.inject({
    method: 'PUT',
    url: `/api/kb/admin/vaults/${VAULT_ARTICLE}/docs/${ARTICLE_DOC_A}`,
    headers: auth,
    payload: { content: MD_ARTICLE_A },
  });
  check(
    'T2 新建按篇-A 200 且 created=true',
    putA.statusCode === 200 && putA.json().created === true,
  );
  const snapsNewA = await app.inject({
    method: 'GET',
    url: `/api/kb/admin/vaults/${VAULT_ARTICLE}/snapshots?path=${encodeURIComponent(ARTICLE_DOC_A)}`,
    headers: auth,
  });
  check(
    'T2a 新建不留快照',
    snapsNewA.statusCode === 200 && (snapsNewA.json().snapshots ?? []).length === 0,
  );
  const govAfterCreate = await db
    .select({ action: kbGovernanceEvents.action })
    .from(kbGovernanceEvents)
    .where(eq(kbGovernanceEvents.vaultId, VAULT_ARTICLE));
  check(
    'T2b 治理审计含 doc_create',
    govAfterCreate.some((r) => r.action === 'doc_create'),
  );
  const putAssetArt = await app.inject({
    method: 'PUT',
    url: `/api/kb/admin/vaults/${VAULT_ARTICLE}/assets/assets/article.png`,
    headers: { ...auth, 'content-type': 'application/octet-stream' },
    payload: Buffer.from(PNG_BYTES),
  });
  check('T2c 附件 PUT 200', putAssetArt.statusCode === 200 && putAssetArt.json().created === true);
  const putB = await app.inject({
    method: 'PUT',
    url: `/api/kb/admin/vaults/${VAULT_ARTICLE}/docs/${ARTICLE_DOC_B}`,
    headers: auth,
    payload: { content: MD_ARTICLE_B },
  });
  check('T3 新建按篇-B 200', putB.statusCode === 200);
  const artKctAuth = kctAuth;
  const searchArt = await app.inject({
    method: 'GET',
    url: `/api/kb/vaults/${VAULT_ARTICLE}/search?q=${encodeURIComponent('艾宾浩斯')}`,
    headers: artKctAuth,
  });
  check(
    'T4 按篇写后可检索',
    searchArt.statusCode === 200 &&
      (searchArt.json().results ?? []).some((h: { path: string }) => h.path === ARTICLE_DOC_A),
  );
  check(
    'T4b 按篇-A 可读',
    (
      await app.inject({
        method: 'GET',
        url: `/api/kb/vaults/${VAULT_ARTICLE}/docs/${ARTICLE_DOC_A}`,
        headers: artKctAuth,
      })
    ).statusCode === 200,
  );
  const conflictA = await app.inject({
    method: 'PUT',
    url: `/api/kb/admin/vaults/${VAULT_ARTICLE}/docs/${ARTICLE_DOC_A}`,
    headers: { ...auth, 'x-kb-content-sha256': '0'.repeat(64) },
    payload: { content: '# conflict\n' },
  });
  check(
    'T4c 错误 sha 覆盖 409 content_conflict',
    conflictA.statusCode === 409 && conflictA.json().error === 'content_conflict',
  );
  const overwriteA = await app.inject({
    method: 'PUT',
    url: `/api/kb/admin/vaults/${VAULT_ARTICLE}/docs/${ARTICLE_DOC_A}`,
    headers: { ...auth, 'x-kb-content-sha256': putA.json().sha256 as string },
    payload: { content: '# 按篇写-A\n\n覆盖后正文：多模态质检。\n' },
  });
  check('T5 覆盖按篇-A 200', overwriteA.statusCode === 200 && overwriteA.json().created === false);
  const snapsA = await app.inject({
    method: 'GET',
    url: `/api/kb/admin/vaults/${VAULT_ARTICLE}/snapshots?path=${encodeURIComponent(ARTICLE_DOC_A)}`,
    headers: auth,
  });
  check(
    'T6 覆盖后快照列表非空',
    snapsA.statusCode === 200 && (snapsA.json().snapshots ?? []).length >= 1,
  );
  const snapId = (snapsA.json().snapshots ?? [])[0]?.id as string | undefined;
  const delB = await app.inject({
    method: 'DELETE',
    url: `/api/kb/admin/vaults/${VAULT_ARTICLE}/docs/${ARTICLE_DOC_B}`,
    headers: auth,
  });
  check('T7 删除按篇-B 200', delB.statusCode === 200);
  const searchAfterDel = await app.inject({
    method: 'GET',
    url: `/api/kb/vaults/${VAULT_ARTICLE}/search?q=${encodeURIComponent('第二篇')}`,
    headers: artKctAuth,
  });
  check(
    'T8 删除后检索不命中 B',
    searchAfterDel.statusCode === 200 &&
      !(searchAfterDel.json().results ?? []).some(
        (h: { path: string }) => h.path === ARTICLE_DOC_B,
      ),
  );
  const snapsB = await app.inject({
    method: 'GET',
    url: `/api/kb/admin/vaults/${VAULT_ARTICLE}/snapshots?path=${encodeURIComponent(ARTICLE_DOC_B)}`,
    headers: auth,
  });
  const snapB = (snapsB.json().snapshots ?? [])[0]?.id as string | undefined;
  check('T9 删除 B 留快照', snapsB.statusCode === 200 && !!snapB);
  const restoreB = await app.inject({
    method: 'POST',
    url: `/api/kb/admin/vaults/${VAULT_ARTICLE}/snapshots/${snapB}/restore`,
    headers: auth,
    payload: {},
  });
  check('T10 恢复快照 B 200', restoreB.statusCode === 200);
  const kctWrite = await app.inject({
    method: 'PUT',
    url: `/api/kb/admin/vaults/${VAULT_ARTICLE}/docs/${encodeURIComponent('evil.md')}`,
    headers: artKctAuth,
    payload: { content: '# evil\n' },
  });
  check('T11 KCT 不能按篇写 401', kctWrite.statusCode === 401);
  const badObs = await app.inject({
    method: 'PUT',
    url: `/api/kb/admin/vaults/${VAULT_ARTICLE}/docs/${encodeURIComponent('.obsidian/x.md')}`,
    headers: auth,
    payload: { content: '# x\n' },
  });
  check(
    'T12 排除目录写 400 invalid_path',
    badObs.statusCode === 400 && badObs.json().error === 'invalid_path',
  );
  check('T13 覆盖 A 快照 id 存在', !!snapId);

  // ── U. 投稿收件（须在 J 禁用 user 之前）──
  const SUB_PATH = '建议/投稿-u.md';
  const SUB_KEYWORD = '投稿验收唯一词M5U';
  const MD_SUB = `# 投稿\n\n${SUB_KEYWORD}\n`;
  const artWriteGrant = await app.inject({
    method: 'PUT',
    url: `/api/kb/admin/vaults/${VAULT_ARTICLE}/grants`,
    headers: auth,
    payload: {
      grants: [
        { accountId: user1Id, canWrite: true },
        { accountId: adminId, canWrite: false },
      ],
    },
  });
  check('U0 恢复 article 可写授权 200', artWriteGrant.statusCode === 200);
  const sub1 = await app.inject({
    method: 'POST',
    url: `/api/kb/vaults/${VAULT_ARTICLE}/submissions`,
    headers: artKctAuth,
    payload: { content: MD_SUB, suggestedTitle: 'U 投稿', suggestedPath: SUB_PATH },
  });
  check(
    'U1 投稿 201 pending',
    sub1.statusCode === 201 &&
      sub1.json().status === 'pending' &&
      sub1.json().suggestedPath === SUB_PATH,
  );
  const subId1 = sub1.json().id as string;
  const sub2 = await app.inject({
    method: 'POST',
    url: `/api/kb/vaults/${VAULT_ARTICLE}/submissions`,
    headers: artKctAuth,
    payload: { content: `${MD_SUB}\n第二份。\n`, suggestedPath: SUB_PATH },
  });
  check(
    'U2 同 suggestedPath 第二份 201',
    sub2.statusCode === 201 && sub2.json().status === 'pending',
  );
  const subId2 = sub2.json().id as string;
  const auditBeforeDetail = (
    await db
      .select({ id: kbAuditEvents.id })
      .from(kbAuditEvents)
      .where(eq(kbAuditEvents.accountId, user1Id))
  ).length;
  const listSub = await app.inject({
    method: 'GET',
    url: `/api/kb/submissions?vaultId=${VAULT_ARTICLE}`,
    headers: artKctAuth,
  });
  check(
    'U3 列表≥2 且无正文',
    listSub.statusCode === 200 &&
      (listSub.json().submissions ?? []).length >= 2 &&
      (listSub.json().submissions ?? []).every(
        (s: { content?: string }) => s.content === undefined,
      ),
  );
  const detailSub = await app.inject({
    method: 'GET',
    url: `/api/kb/submissions/${subId1}`,
    headers: artKctAuth,
  });
  check(
    'U4 详情含正文',
    detailSub.statusCode === 200 && String(detailSub.json().content).includes(SUB_KEYWORD),
  );
  const auditAfterDetail = (
    await db
      .select({ id: kbAuditEvents.id })
      .from(kbAuditEvents)
      .where(eq(kbAuditEvents.accountId, user1Id))
  ).length;
  check('U4b 读投稿不增 kb_audit_events', auditAfterDetail === auditBeforeDetail);
  const statsSub = await app.inject({
    method: 'GET',
    url: '/api/kb/submissions/stats',
    headers: artKctAuth,
  });
  const vaultStat = (statsSub.json().byVault ?? []).find(
    (v: { vaultId: string }) => v.vaultId === VAULT_ARTICLE,
  );
  check(
    'U5 统计 pending≥2',
    statsSub.statusCode === 200 && vaultStat !== undefined && vaultStat.pending >= 2,
  );
  const searchSub = await app.inject({
    method: 'GET',
    url: `/api/kb/vaults/${VAULT_ARTICLE}/search?q=${encodeURIComponent(SUB_KEYWORD)}`,
    headers: artKctAuth,
  });
  check(
    'U6 正式库检索不命中投稿词',
    searchSub.statusCode === 200 &&
      !(searchSub.json().results ?? []).some((h: { path: string }) => h.path === SUB_PATH),
  );
  const govSub = await db
    .select({ action: kbGovernanceEvents.action })
    .from(kbGovernanceEvents)
    .where(eq(kbGovernanceEvents.vaultId, VAULT_ARTICLE));
  check(
    'U7 治理审计含 submission',
    govSub.some((r) => r.action === 'submission'),
  );
  const u2Login = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username: USER2, password: pwd2 },
  });
  const u2Mint = await app.inject({
    method: 'POST',
    url: '/api/kb/credentials',
    headers: { authorization: `Bearer ${u2Login.json().token}` },
  });
  const u2Kct = { authorization: `Bearer ${u2Mint.json().token}` };
  const peekOther = await app.inject({
    method: 'GET',
    url: `/api/kb/submissions/${subId1}`,
    headers: u2Kct,
  });
  check('U8 他人投稿 id 404', peekOther.statusCode === 404);
  const readOnlyGrant = await app.inject({
    method: 'PUT',
    url: `/api/kb/admin/vaults/${VAULT_ARTICLE}/grants`,
    headers: auth,
    payload: { grants: [{ accountId: user1Id, canWrite: false }] },
  });
  check('U8b 改只读 grants 200', readOnlyGrant.statusCode === 200);
  const denyPost = await app.inject({
    method: 'POST',
    url: `/api/kb/vaults/${VAULT_ARTICLE}/submissions`,
    headers: artKctAuth,
    payload: { content: '# x\n' },
  });
  check(
    'U9 只读投稿 403',
    denyPost.statusCode === 403 && denyPost.json().error === 'vault_not_authorized',
  );

  // ── V. 审核合入（须在 J 禁用 user 之前）──
  const V6_KEYWORD = 'M6合入检索词V';
  const MD_APPROVED = `# 合入\n\n${V6_KEYWORD}\n`;
  const adminPending = await app.inject({
    method: 'GET',
    url: `/api/kb/admin/vaults/${VAULT_ARTICLE}/submissions` + '?status=pending',
    headers: auth,
  });
  check(
    'V1 admin 待审队列≥2',
    adminPending.statusCode === 200 && (adminPending.json().submissions ?? []).length >= 2,
  );
  const revDetail = await app.inject({
    method: 'GET',
    url:
      '/api/kb/admin/vaults/' +
      VAULT_ARTICLE +
      '/submissions/' +
      subId1 +
      '?targetPath=' +
      encodeURIComponent(SUB_PATH),
    headers: auth,
  });
  check(
    'V2 审核详情含投稿正文',
    revDetail.statusCode === 200 &&
      String(revDetail.json().content).includes(SUB_KEYWORD) &&
      revDetail.json().formal?.targetPath === SUB_PATH,
  );
  const approve1 = await app.inject({
    method: 'POST',
    url: `/api/kb/admin/vaults/${VAULT_ARTICLE}/submissions/${subId1}/approve`,
    headers: auth,
    payload: {
      targetPath: SUB_PATH,
      content: MD_APPROVED,
      formalSha256: revDetail.json().formal?.exists ? revDetail.json().formal.sha256 : null,
    },
  });
  check(
    'V3 通过合入 200 approved',
    approve1.statusCode === 200 && approve1.json().status === 'approved',
  );
  const searchV6 = await app.inject({
    method: 'GET',
    url: `/api/kb/vaults/${VAULT_ARTICLE}/search?q=${encodeURIComponent(V6_KEYWORD)}`,
    headers: artKctAuth,
  });
  check(
    'V4 合入后可检索',
    searchV6.statusCode === 200 &&
      (searchV6.json().results ?? []).some((h: { path: string }) => h.path === SUB_PATH),
  );
  const userSubAfter = await app.inject({
    method: 'GET',
    url: `/api/kb/submissions/${subId1}`,
    headers: artKctAuth,
  });
  check(
    'V5 投稿人仍见提交版正文',
    userSubAfter.statusCode === 200 &&
      userSubAfter.json().status === 'approved' &&
      String(userSubAfter.json().content).includes(SUB_KEYWORD),
  );
  const revDetail2 = await app.inject({
    method: 'GET',
    url:
      '/api/kb/admin/vaults/' +
      VAULT_ARTICLE +
      '/submissions/' +
      subId2 +
      '?targetPath=' +
      encodeURIComponent(SUB_PATH),
    headers: auth,
  });
  const staleSha = revDetail2.json().formal?.sha256 as string;
  await app.inject({
    method: 'PUT',
    url: `/api/kb/admin/vaults/${VAULT_ARTICLE}/docs/${encodeURIComponent(SUB_PATH)}`,
    headers: auth,
    payload: { content: '# 冲突探测\n' },
  });
  const conflictApprove = await app.inject({
    method: 'POST',
    url: `/api/kb/admin/vaults/${VAULT_ARTICLE}/submissions/${subId2}/approve`,
    headers: auth,
    payload: { targetPath: SUB_PATH, content: '# 另一篇\n', formalSha256: staleSha },
  });
  check(
    'V6 正式正文已变 409 content_conflict',
    conflictApprove.statusCode === 409 && conflictApprove.json().error === 'content_conflict',
  );
  const reject2 = await app.inject({
    method: 'POST',
    url: `/api/kb/admin/vaults/${VAULT_ARTICLE}/submissions/${subId2}/reject`,
    headers: auth,
    payload: {},
  });
  check('V7 驳回 pending 200', reject2.statusCode === 200 && reject2.json().status === 'rejected');
  const govReview = await db
    .select({ action: kbGovernanceEvents.action })
    .from(kbGovernanceEvents)
    .where(eq(kbGovernanceEvents.vaultId, VAULT_ARTICLE));
  check(
    'V8 治理含 submission_approve/reject',
    govReview.some((r) => r.action === 'submission_approve') &&
      govReview.some((r) => r.action === 'submission_reject'),
  );

  // ── W. admin 只读消费（须在 J 之前）──
  const auditCountBeforeW = (await db.select({ id: kbAuditEvents.id }).from(kbAuditEvents)).length;
  const wTree = await app.inject({
    method: 'GET',
    url: `/api/kb/admin/vaults/${VAULT_ARTICLE}/tree`,
    headers: auth,
  });
  check('W1 admin tree 200', wTree.statusCode === 200 && Array.isArray(wTree.json().tree));
  const wDoc = await app.inject({
    method: 'GET',
    url: `/api/kb/admin/vaults/${VAULT_ARTICLE}/docs/${encodeURIComponent(ARTICLE_DOC_A)}`,
    headers: auth,
  });
  check(
    'W2 admin 读篇 sha256',
    wDoc.statusCode === 200 &&
      typeof wDoc.json().sha256 === 'string' &&
      wDoc.json().sha256.length === 64,
  );
  await app.inject({
    method: 'PUT',
    url: `/api/kb/admin/vaults/${VAULT_ARTICLE}/docs/${encodeURIComponent('入链源.md')}`,
    headers: auth,
    payload: { content: `# 入链\n\n见 [[${ARTICLE_DOC_A.replace(/\.md$/, '')}]]。\n` },
  });
  const wBl = await app.inject({
    method: 'GET',
    url: `/api/kb/admin/vaults/${VAULT_ARTICLE}/backlinks?path=${encodeURIComponent(ARTICLE_DOC_A)}`,
    headers: auth,
  });
  check(
    'W3 backlinks 命中入链源',
    wBl.statusCode === 200 &&
      (wBl.json().links ?? []).some((l: { fromPath: string }) => l.fromPath === '入链源.md'),
  );
  const auditCountAfterW = (await db.select({ id: kbAuditEvents.id }).from(kbAuditEvents)).length;
  check('W4 admin 读链无新访问审计', auditCountBeforeW === auditCountAfterW);

  // J. KCT 生命周期：过期 401；账号禁用即失效（既有 KCT 401）
  await db.insert(kbCredentials).values({
    id: uuidv7(),
    accountId: user1Id,
    tokenHash: sha256Hex(EXPIRED_TOKEN),
    scope: 'kb:read',
    vaultSnapshot: [{ vaultId: VAULT_ID, displayName: 'x' }],
    expiresAt: new Date(Date.now() - 3_600_000),
  });
  const expired = await app.inject({
    method: 'GET',
    url: '/api/kb/vaults',
    headers: { authorization: `Bearer ${EXPIRED_TOKEN}` },
  });
  check('J1 过期 KCT 401', expired.statusCode === 401);

  const disable = await app.inject({
    method: 'POST',
    url: `/api/admin/accounts/${user1Id}/disable`,
    headers: auth,
  });
  check('J2 admin 禁用 user 200', disable.statusCode === 200);
  const afterDisable = await app.inject({ method: 'GET', url: '/api/kb/vaults', headers: kctAuth });
  check('J3 禁用后原 KCT 401（与 session 失效语义一致）', afterDisable.statusCode === 401);

  // ── M. admin 上传装载：单层包裹下钻 + 统计/排除摘要 + 列表呈现 + 消费 ──
  const up1 = await app.inject({
    method: 'POST',
    url: '/api/kb/admin/vaults/upload',
    headers: auth,
    payload: uploadForm(VAULT_SAMPLE, '样例知识库 v1', wrappedZip),
  });
  const up1j = up1.json();
  check(
    '单层包裹包上传 200（下钻后 docCount=3 assetCount=1）',
    up1.statusCode === 200 &&
      up1j.vaultId === VAULT_SAMPLE &&
      up1j.displayName === '样例知识库 v1' &&
      up1j.docCount === 3 &&
      up1j.assetCount === 1 &&
      typeof up1j.indexedAt === 'string',
  );
  check(
    'excluded 摘要含 .obsidian 与 templates',
    Array.isArray(up1j.excluded) &&
      up1j.excluded.includes('.obsidian') &&
      up1j.excluded.includes('templates'),
  );
  console.log(
    `[M 上传] docCount=${up1j.docCount} assetCount=${up1j.assetCount} excluded=${(up1j.excluded ?? []).join(',')}`,
  );

  const list1 = await app.inject({ method: 'GET', url: '/api/kb/admin/vaults', headers: auth });
  check(
    'admin vaults 列表呈现（docCount=3）',
    list1.statusCode === 200 &&
      (list1.json().vaults ?? []).some(
        (v: { vaultId: string; docCount: number }) =>
          v.vaultId === VAULT_SAMPLE && v.docCount === 3,
      ),
  );

  // 消费链准备：授权 admin + 铸 KCT（授权集含样例 vault，N 段镜像替换后仍可消费旧/新文档）
  const grantAdmin = await app.inject({
    method: 'PUT',
    url: `/api/kb/admin/vaults/${VAULT_SAMPLE}/grants`,
    headers: auth,
    payload: { grants: [{ accountId: adminId, canWrite: false }] },
  });
  check('grants 授权 admin 200', grantAdmin.statusCode === 200);
  const adminMint = await app.inject({ method: 'POST', url: '/api/kb/credentials', headers: auth });
  check(
    'admin 铸 KCT 200',
    adminMint.statusCode === 200 && typeof adminMint.json().token === 'string',
  );
  adminKct = adminMint.json().token;
  const adminKctAuth = { authorization: `Bearer ${adminKct}` };

  const sampleSearch = await app.inject({
    method: 'GET',
    url: `/api/kb/vaults/${VAULT_SAMPLE}/search?q=${encodeURIComponent('多模态质检')}`,
    headers: adminKctAuth,
  });
  const sampleHits = (sampleSearch.json().results ?? []) as { path: string; title: string }[];
  check(
    'search 消费正常（中文 H1 命中子目录文档）',
    sampleSearch.statusCode === 200 &&
      sampleHits.length > 0 &&
      sampleHits[0]!.path === '01-能力/多模态质检.md' &&
      sampleHits[0]!.title === '能力-多模态质检',
  );

  // ── N. 已有库拒绝再次整包上传 ──
  const up2 = await app.inject({
    method: 'POST',
    url: '/api/kb/admin/vaults/upload',
    headers: auth,
    payload: uploadForm(VAULT_SAMPLE, '样例知识库 v1', twoMdZip),
  });
  check(
    'N1 已有库重复上传 409 vault_already_exists',
    up2.statusCode === 409 && up2.json().error === 'vault_already_exists',
  );
  const listAfterDup = await app.inject({
    method: 'GET',
    url: '/api/kb/admin/vaults',
    headers: auth,
  });
  check(
    'N2 首装统计不变（docCount 仍为 3）',
    listAfterDup.statusCode === 200 &&
      (listAfterDup.json().vaults ?? []).some(
        (v: { vaultId: string; docCount: number }) =>
          v.vaultId === VAULT_SAMPLE && v.docCount === 3,
      ),
  );
  const edgeDoc = await app.inject({
    method: 'GET',
    url: `/api/kb/vaults/${VAULT_SAMPLE}/docs/${encodeURIComponent('01-能力/边缘计算.md')}`,
    headers: adminKctAuth,
  });
  check('N3 首装文档仍可读（未被二次整包擦掉）', edgeDoc.statusCode === 200);

  // ── O. 上传安全与失败（拒绝码 + 无目录落盘）──
  const badId = await app.inject({
    method: 'POST',
    url: '/api/kb/admin/vaults/upload',
    headers: auth,
    payload: uploadForm('Verify-KB-Upper', '非法 ID', oneMdZip),
  });
  check(
    'O1 大写 vaultId 400 invalid_vault_id 且无目录落盘',
    badId.statusCode === 400 &&
      badId.json().error === 'invalid_vault_id' &&
      !dirExists(join(vaultRoot(), 'Verify-KB-Upper')),
  );
  const noMd = await app.inject({
    method: 'POST',
    url: '/api/kb/admin/vaults/upload',
    headers: auth,
    payload: uploadForm(VAULT_NOMD, '无文档包', noMdZip),
  });
  check(
    'O2 仅 png 包 400 no_markdown_files 且无目录残留',
    noMd.statusCode === 400 &&
      noMd.json().error === 'no_markdown_files' &&
      !dirExists(join(vaultRoot(), VAULT_NOMD)),
  );
  const slip = await app.inject({
    method: 'POST',
    url: '/api/kb/admin/vaults/upload',
    headers: auth,
    payload: uploadForm(VAULT_SLIP, '穿越包', slipZip),
  });
  check(
    'O3 zip-slip 包 400 invalid_entry 且未逃逸落盘',
    slip.statusCode === 400 &&
      slip.json().error === 'invalid_entry' &&
      !dirExists(join(vaultRoot(), VAULT_SLIP)) &&
      !statSync(join(vaultRoot(), 'evil.md'), { throwIfNoEntry: false }),
  );

  // ── P. 注销链：上传 → 授权 → 铸 KCT → 消费 → 注销 → 注册兜底 → entitlement 回落 ──
  const pwd3 = randomBytes(12).toString('base64url');
  const mk3 = await app.inject({
    method: 'POST',
    url: '/api/admin/accounts',
    headers: auth,
    payload: { username: USER3, password: pwd3, displayName: 'KB 注销链用户', role: 'user' },
  });
  check('P1 建测试账号 verify-kb-user3 200', mk3.statusCode === 200);
  user3Id = mk3.statusCode === 200 ? (mk3.json().id ?? '') : '';

  const upLife = await app.inject({
    method: 'POST',
    url: '/api/kb/admin/vaults/upload',
    headers: auth,
    payload: uploadForm(VAULT_LIFE, '注销链验证库', lifeZip),
  });
  check(
    'P2 上传注销链 vault 200（docCount=1）',
    upLife.statusCode === 200 && upLife.json().docCount === 1,
  );

  const grantUser3 = await app.inject({
    method: 'PUT',
    url: `/api/kb/admin/vaults/${VAULT_LIFE}/grants`,
    headers: auth,
    payload: { grants: [{ accountId: user3Id, canWrite: false }] },
  });
  check('P3 grants 授权 user3 200', grantUser3.statusCode === 200);

  const user3Login = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username: USER3, password: pwd3 },
  });
  const user3Token: string = user3Login.json().token ?? '';
  check('P4 user3 登录 200', user3Login.statusCode === 200 && user3Token !== '');
  const user3Mint = await app.inject({
    method: 'POST',
    url: '/api/kb/credentials',
    headers: { authorization: `Bearer ${user3Token}` },
  });
  check(
    'P5 user3 铸 KCT 200 且授权集含注销链 vault',
    user3Mint.statusCode === 200 &&
      (user3Mint.json().vaults ?? []).some((v: { vaultId: string }) => v.vaultId === VAULT_LIFE),
  );
  const user3KctAuth = { authorization: `Bearer ${user3Mint.json().token}` };

  const lifeList = await app.inject({
    method: 'GET',
    url: '/api/kb/vaults',
    headers: user3KctAuth,
  });
  check(
    'P6 KCT vaults 列表含注销链 vault',
    lifeList.statusCode === 200 &&
      (lifeList.json().vaults ?? []).some((v: { vaultId: string }) => v.vaultId === VAULT_LIFE),
  );

  // 一次 KB 读访问（search）：既验证消费，也为 R 段审计 username 断言落一条带 vaultId 的事件
  const lifeSearch = await app.inject({
    method: 'GET',
    url: `/api/kb/vaults/${VAULT_LIFE}/search?q=${encodeURIComponent('注销链')}`,
    headers: user3KctAuth,
  });
  check(
    'P7 注销链 vault search 消费 200 命中',
    lifeSearch.statusCode === 200 && (lifeSearch.json().results ?? []).length > 0,
  );

  const del = await app.inject({
    method: 'DELETE',
    url: `/api/kb/admin/vaults/${VAULT_LIFE}`,
    headers: auth,
  });
  check(
    'P8 DELETE 注销 200 removed=true',
    del.statusCode === 200 && del.json().removed === true && del.json().vaultId === VAULT_LIFE,
  );
  check('P9 物理目录已移除', !dirExists(join(vaultRoot(), VAULT_LIFE)));

  const listAfterDel = await app.inject({
    method: 'GET',
    url: '/api/kb/admin/vaults',
    headers: auth,
  });
  check(
    'P10 admin 列表不含已注销 vault',
    listAfterDel.statusCode === 200 &&
      !(listAfterDel.json().vaults ?? []).some(
        (v: { vaultId: string }) => v.vaultId === VAULT_LIFE,
      ),
  );

  const kctAfterDel = await app.inject({
    method: 'GET',
    url: '/api/kb/vaults',
    headers: user3KctAuth,
  });
  check(
    'P11 既有 KCT 注册兜底：vaults 列表不含已注销 vault',
    kctAfterDel.statusCode === 200 &&
      !(kctAfterDel.json().vaults ?? []).some((v: { vaultId: string }) => v.vaultId === VAULT_LIFE),
  );

  const ent3 = await app.inject({
    method: 'GET',
    url: '/api/entitlement',
    headers: { authorization: `Bearer ${user3Token}` },
  });
  check(
    'P12 user3 entitlement kb 仍在且不含已注销 vault',
    ent3.statusCode === 200 &&
      ent3.json().kb !== null &&
      !(ent3.json().kb.toolPatch?.vaults ?? []).some(
        (v: { vaultId: string }) => v.vaultId === VAULT_LIFE,
      ),
  );

  const delAgain = await app.inject({
    method: 'DELETE',
    url: `/api/kb/admin/vaults/${VAULT_LIFE}`,
    headers: auth,
  });
  check(
    'P13 再 DELETE 404 vault_not_registered',
    delAgain.statusCode === 404 && delAgain.json().error === 'vault_not_registered',
  );

  // ── Q. KCT 活跃凭据查询：状态派生 + 不泄露 token 哈希 ──
  const kctQuery1 = await app.inject({
    method: 'GET',
    url: `/api/kb/admin/credentials?accountId=${user3Id}`,
    headers: auth,
  });
  const kctRows1 = (kctQuery1.json().credentials ?? []) as Record<string, unknown>[];
  const hasLifeVault = (r: Record<string, unknown>): boolean =>
    Array.isArray(r.vaults) &&
    (r.vaults as { vaultId: string }[]).some((v) => v.vaultId === VAULT_LIFE);
  const lifeRow = kctRows1.find(hasLifeVault);
  check(
    'Q1 KCT 行 status=active、username 正确、vaults 铸造时点记录含 vaultId',
    kctQuery1.statusCode === 200 &&
      !!lifeRow &&
      lifeRow.status === 'active' &&
      lifeRow.username === USER3 &&
      lifeRow.revokedAt === null,
  );
  // 手工置过期（先例：J 段直接操纵 kb_credentials 行）→ status 派生 expired
  await db
    .update(kbCredentials)
    .set({ expiresAt: new Date(Date.now() - 3_600_000) })
    .where(eq(kbCredentials.accountId, user3Id));
  const kctQuery2 = await app.inject({
    method: 'GET',
    url: `/api/kb/admin/credentials?accountId=${user3Id}`,
    headers: auth,
  });
  const lifeRow2 = ((kctQuery2.json().credentials ?? []) as Record<string, unknown>[]).find(
    hasLifeVault,
  );
  check(
    'Q2 手工置过期后 status=expired',
    kctQuery2.statusCode === 200 && !!lifeRow2 && lifeRow2.status === 'expired',
  );
  const kctRaw = JSON.stringify(kctQuery2.json());
  check(
    'Q3 响应序列化不含 tokenHash / token_hash 字样',
    !kctRaw.includes('tokenHash') && !kctRaw.includes('token_hash'),
  );

  // ── R. 审计 username 增补：过滤该 vault 的事件逐项带 username ──
  const auditLife = await app.inject({
    method: 'GET',
    url: `/api/kb/admin/audit?vaultId=${VAULT_LIFE}&limit=50`,
    headers: auth,
  });
  const lifeEvents = (auditLife.json().events ?? []) as Record<string, unknown>[];
  check(
    '审计事件含 username 且等于测试账号用户名',
    auditLife.statusCode === 200 &&
      lifeEvents.length > 0 &&
      lifeEvents.every((e) => e.username === USER3),
  );

  // ── S. 包超限（须放最后：收窄上限会波及后续上传用例，置于全部上传用例之后并即时还原）──
  setPackageMaxBytesForTests(100);
  const overLimit = await app.inject({
    method: 'POST',
    url: '/api/kb/admin/vaults/upload',
    headers: auth,
    payload: uploadForm(VAULT_TOOBIG, '超限包', twoMdZip),
  });
  setPackageMaxBytesForTests(undefined);
  check(
    'S1 包超限 413 package_too_large 且无目录残留',
    overLimit.statusCode === 413 &&
      overLimit.json().error === 'package_too_large' &&
      !dirExists(join(vaultRoot(), VAULT_TOOBIG)),
  );
} finally {
  // L. 清理（外键依赖序：审计 → 凭据 → 授权 → vault → 会话 → 账号）；保留 data/vaults/obsidian-kb（gitignored dev 数据）
  setPackageMaxBytesForTests(undefined); // S 段上限注入的兜底还原（正常路径已即时还原）
  try {
    const userIds = [user1Id, user2Id, user3Id].filter((id) => id !== '');
    // 审计清理只按测试账号精确删（user1/2/3）——不按 vaultId 整删 obsidian-kb、不删 admin：
    // admin 与 vault 的审计流含真机使用历史（用户环境），verify 不应摧毁
    if (userIds.length > 0)
      await db.delete(kbAuditEvents).where(inArray(kbAuditEvents.accountId, userIds));
    await db.delete(kbAuditEvents).where(inArray(kbAuditEvents.vaultId, NEW_VAULTS));
    await db.delete(kbCredentials).where(eq(kbCredentials.tokenHash, sha256Hex(EXPIRED_TOKEN)));
    // admin 侧测试 KCT 按哈希精确清理（M 段消费用 + K 段治理作废用；不动 admin 真机 KCT 行）
    if (adminKct !== '')
      await db.delete(kbCredentials).where(eq(kbCredentials.tokenHash, sha256Hex(adminKct)));
    if (governKct !== '')
      await db.delete(kbCredentials).where(eq(kbCredentials.tokenHash, sha256Hex(governKct)));
    if (userIds.length > 0)
      await db.delete(kbCredentials).where(inArray(kbCredentials.accountId, userIds));
    // obsidian-kb 为用户环境库（桌面真机在用）：注册行与 admin 授权保留，只清测试账号授权——
    // 整行删 grants/kbVaults 会摧毁用户环境（实时授权下桌面立即断供）
    if (userIds.length > 0) {
      await db
        .delete(kbGrants)
        .where(and(eq(kbGrants.vaultId, VAULT_ID), inArray(kbGrants.accountId, userIds)));
    }
    await db.delete(kbGrants).where(inArray(kbGrants.vaultId, NEW_VAULTS));
    await db.delete(kbGovernanceEvents).where(inArray(kbGovernanceEvents.vaultId, NEW_VAULTS));
    await db.delete(kbSubmissions).where(inArray(kbSubmissions.vaultId, NEW_VAULTS));
    await db.delete(kbContentSnapshots).where(inArray(kbContentSnapshots.vaultId, NEW_VAULTS));
    await db.delete(kbVaults).where(inArray(kbVaults.vaultId, NEW_VAULTS));
    // 自建 vault 物理目录逐个移除（禁目录级误伤：不动 obsidian-kb 等既有 vault，更不删 vaults 根）
    for (const id of NEW_VAULTS) {
      rmSync(join(vaultRoot(), id), { recursive: true, force: true });
      rmSync(join(revisionsRoot(), id), { recursive: true, force: true });
      rmSync(join(inboxRoot(), id), { recursive: true, force: true });
    }
    // 账号删除前置：sessions 无级联；按用户名兜底清残留（前次运行失败可能未拿到 id）
    const residue = await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(inArray(accounts.username, [USER1, USER2, USER3]));
    const ids = [...new Set([...residue.map((r) => r.id), ...userIds])];
    if (ids.length > 0) {
      await db.delete(sessions).where(inArray(sessions.accountId, ids));
      await db.delete(accounts).where(inArray(accounts.id, ids));
    }
    console.log(
      `[L 清理] DB 测试数据已删除（账号×${ids.length}、自建 vault 行/grants/KCT/审计行）与自建 vault 目录×${NEW_VAULTS.length}；obsidian-kb 注册行与 admin 授权保留（用户环境库）`,
    );
  } catch (err) {
    console.error(`[L 清理] 失败：${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  }
  await app.close();
}

console.log(results.join('\n'));
console.log(process.exitCode ? '\n存在失败项' : '\n全部通过');
