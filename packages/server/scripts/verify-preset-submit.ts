// 专家发包链路 API 级验收（真实 PG（.env）+ buildApp inject 无监听端口）。
// 覆盖：三通道（机器 token / admin 凭据 / 非 admin 凭据+谱系）、谱系四变体、红线、32MiB 限额、
// 幂等三查、submitted_by 归属、凭据生命周期（铸造门/撤销/401）、发布/禁用、下载、
// 打包映射契约回环（改写+排除经真实通道）。
// 用法：pnpm verify:preset-submit
import '../src/env.js';
import { createHash } from 'node:crypto';
import { mkdtempSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq, inArray } from 'drizzle-orm';
import { extractTar, packTar } from '@dsh-enterprise/shared';
import { db } from '../src/db/index.js';
import {
  accounts,
  machines,
  presetVersions,
  presets,
  sessions,
  settings,
  submitCredentials,
} from '../src/db/schema.js';
import { buildApp } from '../src/app.js';
import { applyMigrations } from './apply-migrations.js';
import { bundleAbsPath } from '../src/presets/bundle-store.js';
// 打包器与插件同源（真实映射契约：排除清单 + customSkillDirs 改写经真实上传/下载通道回环）
import { packBundle } from '../../enterprise-plugins/enterprise-publish/lib/pack.js';

const results: string[] = [];
const check = (name: string, cond: boolean) => {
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

const PRESET_A = 'verify-ps-expert';
const PRESET_B = 'verify-ps-other';
const PRESET_C = 'verify-ps-redline';
const PRESET_D = 'verify-ps-big';
const TEST_PRESETS = [PRESET_A, PRESET_B, PRESET_C, PRESET_D];
const USER = 'verify-ps-user';
const USER_NOGR = 'verify-ps-nogr';
const MACHINE_NAME = 'verify-ps-machine';

// ── 夹具：开发面产出形态（官方 knowledge-cards 实证 IIFE 双形态）──────────
function iifePatch(presetId: string): string {
  return `- insert:
    - id: preset-${presetId}
      name: '@deepseek-ai/dsh-agent-preset'
      config:
        id: ${presetId}
        plugins:
          - id: skill-filesystem
            name: '@deepseek-ai/dsh-skill-filesystem'
            config:
              customSkillDirs:
                - !!js |-
                    (() => {
                      if (typeof dshHomePath === 'function') {
                        try { return dshHomePath('preset-bundles', '${presetId}', 'skills') } catch {}
                      }
                      const home = process.env.DSH_HOME || ((process.env.USERPROFILE || '') + '/.dsh')
                      return String(home).replace(/[\\\\/]+$/, '') + '/preset-bundles/${presetId}/skills'
                    })()
`;
}

interface BundleOpts {
  devResidue?: boolean; // 携带 .tmp/、__pycache__/*.pyc 开发残留（打包排除清单对象）
  redlineFile?: boolean; // 携带 .credentials.yaml（红线对象）
  extraFile?: string; // 追加文件（制造内容差异）
}

function buildBundleDir(presetId: string, opts: BundleOpts = {}): string {
  const root = mkdtempSync(join(tmpdir(), `ent-ps-${presetId}-`));
  mkdirSync(join(root, 'skills', 'demo'), { recursive: true });
  writeFileSync(join(root, 'skills', 'demo', 'SKILL.md'), `# ${presetId}\n`, 'utf8');
  writeFileSync(
    join(root, 'package.json'),
    `${JSON.stringify({ name: `@local/dsh-${presetId}-preset`, version: '1.0.0', private: true, type: 'module', dsh: { bundle: { patch: './cordis.patch.yml' } } }, null, 2)}\n`,
    'utf8',
  );
  writeFileSync(join(root, 'cordis.patch.yml'), iifePatch(presetId), 'utf8');
  if (opts.devResidue) {
    mkdirSync(join(root, '.tmp'), { recursive: true });
    writeFileSync(join(root, '.tmp', 'scratch.cjs'), 'junk', 'utf8');
    mkdirSync(join(root, 'scripts', '__pycache__'), { recursive: true });
    writeFileSync(join(root, 'scripts', '__pycache__', 'a.cpython-312.pyc'), 'junk', 'utf8');
    writeFileSync(join(root, 'scripts', 'keep.py'), 'x = 1\n', 'utf8');
  }
  if (opts.redlineFile) writeFileSync(join(root, '.credentials.yaml'), 'version: 1\n', 'utf8');
  if (opts.extraFile) writeFileSync(join(root, opts.extraFile), 'diff\n', 'utf8');
  return root;
}

// multipart 拼装（Buffer 形态——字符串 payload 经 UTF-8 编码会破坏二进制，verify:artifact-sync 实证）
const BOUNDARY = '---------------------------psv';
function multipartForm(
  version: string,
  patchYaml: string,
  tar: Buffer,
  parentVersionId?: string,
): Buffer {
  const parts: Buffer[] = [];
  const field = (name: string, value: string) =>
    parts.push(
      Buffer.from(
        `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
        'utf8',
      ),
    );
  field('version', version);
  field('patchYaml', patchYaml);
  if (parentVersionId) field('parentVersionId', parentVersionId);
  parts.push(
    Buffer.from(
      `--${BOUNDARY}\r\nContent-Disposition: form-data; name="bundle"; filename="b.tar"\r\nContent-Type: application/octet-stream\r\n\r\n`,
      'utf8',
    ),
    tar,
    Buffer.from(`\r\n--${BOUNDARY}--\r\n`, 'utf8'),
  );
  return Buffer.concat(parts);
}

interface UploadArgs {
  presetId: string;
  version: string;
  tar: Buffer;
  patchYaml: string;
  machineToken?: string;
  submitToken?: string;
  parentVersionId?: string;
}

const app = await buildApp();

async function upload(
  args: UploadArgs,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const headers: Record<string, string> = {
    'content-type': `multipart/form-data; boundary=${BOUNDARY}`,
  };
  if (args.machineToken) headers['x-machine-token'] = args.machineToken;
  if (args.submitToken) headers.authorization = `Bearer ${args.submitToken}`;
  const res = await app.inject({
    method: 'POST',
    url: `/api/presets/${args.presetId}/versions`,
    headers,
    payload: multipartForm(args.version, args.patchYaml, args.tar, args.parentVersionId),
  });
  let body: Record<string, unknown> = {};
  try {
    body = res.json() as Record<string, unknown>;
  } catch {
    // 非 JSON 体保持空
  }
  return { status: res.statusCode, body };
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

// 白名单快照（共享 DB：finally 还原）
let prevAllowlist: { value: string }[] = [];
// admin 铸造行快照（finally 回收）：脚本运行中会替 admin 铸造 ENTERPRISE_SUBMIT（admin 是
// 共享真账号，其凭据行不属于测试数据——快照外的新铸行必须回收，防止测试凭据行累积泄漏）
let adminId: string | null = null;
const prevAdminCredIds = new Set<string>();

try {
  await applyMigrations(); // 0007（submitted_by + submit_credentials）幂等应用

  // ── 准备：admin / 测试账号 / 机器 token ──
  const adminToken = await login(adminUsername, adminPassword);
  const auth = { authorization: `Bearer ${adminToken}` };

  const mkAccount = async (username: string): Promise<void> => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/accounts',
      headers: auth,
      payload: { username, password: 'verify-ps-pass-1', displayName: `验收-${username}` },
    });
    if (res.statusCode !== 200 && res.statusCode !== 409)
      throw new Error(`建账号失败 ${username}：${res.body}`);
  };
  await mkAccount(USER);
  await mkAccount(USER_NOGR);
  const userToken = await login(USER, 'verify-ps-pass-1');

  const mk = await app.inject({
    method: 'POST',
    url: '/api/machines',
    headers: auth,
    payload: { name: MACHINE_NAME },
  });
  const machineToken = mk.json().token as string;

  prevAllowlist = await db
    .select()
    .from(settings)
    .where(eq(settings.key, 'preset_submit_allowlist'));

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

  // ── 1. 机器通道（零回归 + submittedBy 空）──
  const fixtureA = packBundle(buildBundleDir(PRESET_A, { devResidue: true }), PRESET_A);
  const machineUpload = await upload({
    presetId: PRESET_A,
    version: '1.0.0',
    tar: fixtureA.tarBuffer,
    patchYaml: fixtureA.patchYaml,
    machineToken,
  });
  check(
    '机器通道上传成功（draft）',
    machineUpload.status === 200 && machineUpload.body.status === 'draft',
  );
  const rowA10 = (
    await db.select().from(presetVersions).where(eq(presetVersions.presetId, PRESET_A)).limit(1)
  )[0]!;
  check('机器通道 submittedBy 为空（机器通道标注依据）', rowA10.submittedBy === null);

  // ── 2. 幂等三查：同版本同内容放行 / 同版本异内容 409 ──
  const idem = await upload({
    presetId: PRESET_A,
    version: '1.0.0',
    tar: fixtureA.tarBuffer,
    patchYaml: fixtureA.patchYaml,
    machineToken,
  });
  check(
    '幂等放行（同版本同内容 idempotent）',
    idem.status === 200 && idem.body.idempotent === true,
  );
  const fixtureA2 = packBundle(buildBundleDir(PRESET_A, { extraFile: 'DIFF.md' }), PRESET_A);
  const conflict = await upload({
    presetId: PRESET_A,
    version: '1.0.0',
    tar: fixtureA2.tarBuffer,
    patchYaml: fixtureA2.patchYaml,
    machineToken,
  });
  check('同版本异内容 409', conflict.status === 409);
  check(
    '409 后既有版本 bundle 完好（幂等三查不伤已登记内容）',
    existsSync(bundleAbsPath(`bundles/${PRESET_A}/1.0.0.tar`)) &&
      createHash('sha256')
        .update(readFileSync(bundleAbsPath(`bundles/${PRESET_A}/1.0.0.tar`)))
        .digest('hex') === rowA10.bundleSha256,
  );

  // ── 3. 无凭据 / 无授权拒绝 ──
  const noAuth = await app.inject({
    method: 'POST',
    url: `/api/presets/${PRESET_A}/versions`,
    headers: { 'content-type': `multipart/form-data; boundary=${BOUNDARY}` },
    payload: multipartForm('9.9.9', fixtureA.patchYaml, fixtureA.tarBuffer),
  });
  check('无凭据 401', noAuth.statusCode === 401);
  const mintNoGrant = await app.inject({
    method: 'POST',
    url: '/api/presets/submit-credentials',
    headers: { authorization: `Bearer ${userToken}` },
  });
  check(
    '未开通账号铸造 403 no_submit_grant',
    mintNoGrant.statusCode === 403 && mintNoGrant.json().error === 'no_submit_grant',
  );

  // ── 4. 白名单治理 ──
  const grantsBad = await app.inject({
    method: 'PUT',
    url: '/api/presets/submit-grants',
    headers: auth,
    payload: { usernames: [USER, 'ghost-user'] },
  });
  check(
    '白名单含未知用户名 400',
    grantsBad.statusCode === 400 && grantsBad.json().error === 'unknown_usernames',
  );
  const grantsPut = await app.inject({
    method: 'PUT',
    url: '/api/presets/submit-grants',
    headers: auth,
    payload: { usernames: [USER] },
  });
  check(
    '白名单设置成功（排序去重）',
    grantsPut.statusCode === 200 && JSON.stringify(grantsPut.json().usernames) === `["${USER}"]`,
  );
  const grantsGet = await app.inject({
    method: 'GET',
    url: '/api/presets/submit-grants',
    headers: auth,
  });
  check(
    '白名单查询回读',
    grantsGet.statusCode === 200 && JSON.stringify(grantsGet.json().usernames) === `["${USER}"]`,
  );

  // ── 5. admin 直提（无谱系强制）──
  const adminMint = await app.inject({
    method: 'POST',
    url: '/api/presets/submit-credentials',
    headers: auth,
  });
  check(
    'admin 铸造成功',
    adminMint.statusCode === 200 && typeof adminMint.json().token === 'string',
  );
  const adminSubmitToken = adminMint.json().token as string;
  const adminRow = (
    await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(eq(accounts.username, adminUsername))
      .limit(1)
  )[0]!;
  const adminUpload = await upload({
    presetId: PRESET_A,
    version: '1.1.0',
    tar: fixtureA.tarBuffer,
    patchYaml: fixtureA.patchYaml,
    submitToken: adminSubmitToken,
  });
  check('admin 直提成功（无谱系强制）', adminUpload.status === 200);
  const rowA11 = (
    await db
      .select()
      .from(presetVersions)
      .where(and(eq(presetVersions.presetId, PRESET_A), eq(presetVersions.version, '1.1.0')))
      .limit(1)
  )[0]!;
  check('admin 提交 submittedBy 归属 admin', rowA11.submittedBy === adminRow.id);

  // ── 6. 非 admin 谱系四变体 ──
  const userMint = await app.inject({
    method: 'POST',
    url: '/api/presets/submit-credentials',
    headers: { authorization: `Bearer ${userToken}` },
  });
  check('白名单账号铸造成功', userMint.statusCode === 200);
  const userSubmitToken = userMint.json().token as string;
  const userRow = (
    await db.select({ id: accounts.id }).from(accounts).where(eq(accounts.username, USER)).limit(1)
  )[0]!;

  // 变体 0：缺 parentVersionId → 400
  const lin0 = await upload({
    presetId: PRESET_A,
    version: '1.2.0',
    tar: fixtureA.tarBuffer,
    patchYaml: fixtureA.patchYaml,
    submitToken: userSubmitToken,
  });
  check(
    '非 admin 无谱系 400 parent_version_required',
    lin0.status === 400 && lin0.body.error === 'parent_version_required',
  );

  // 准备变体数据：B preset published 版本（他 preset）、A v1.0.0 published、A v1.1.0 draft
  const fixtureB = packBundle(buildBundleDir(PRESET_B), PRESET_B);
  await upload({
    presetId: PRESET_B,
    version: '1.0.0',
    tar: fixtureB.tarBuffer,
    patchYaml: fixtureB.patchYaml,
    machineToken,
  });
  const pubB = await app.inject({
    method: 'POST',
    url: `/api/presets/${PRESET_B}/versions/1.0.0/publish`,
    headers: auth,
  });
  if (pubB.statusCode !== 200) throw new Error('夹具发布失败（B）');
  const rowB = (
    await db.select().from(presetVersions).where(eq(presetVersions.presetId, PRESET_B)).limit(1)
  )[0]!;
  const pubA = await app.inject({
    method: 'POST',
    url: `/api/presets/${PRESET_A}/versions/1.0.0/publish`,
    headers: auth,
  });
  if (pubA.statusCode !== 200) throw new Error('夹具发布失败（A v1.0.0）');
  const rowA10pub = (
    await db
      .select()
      .from(presetVersions)
      .where(and(eq(presetVersions.presetId, PRESET_A), eq(presetVersions.version, '1.0.0')))
      .limit(1)
  )[0]!;

  // 变体 1：指向他 preset → 400
  const lin1 = await upload({
    presetId: PRESET_A,
    version: '1.2.0',
    tar: fixtureA.tarBuffer,
    patchYaml: fixtureA.patchYaml,
    submitToken: userSubmitToken,
    parentVersionId: rowB.id,
  });
  check(
    '谱系指向他 preset 400',
    lin1.status === 400 && lin1.body.error === 'parent_version_invalid',
  );

  // 变体 2：指向非 published（A v1.1.0 draft）→ 400
  const lin2 = await upload({
    presetId: PRESET_A,
    version: '1.2.0',
    tar: fixtureA.tarBuffer,
    patchYaml: fixtureA.patchYaml,
    submitToken: userSubmitToken,
    parentVersionId: rowA11.id,
  });
  check(
    '谱系指向 draft 版本 400',
    lin2.status === 400 && lin2.body.error === 'parent_version_invalid',
  );

  // 变体 3：合法（A v1.0.0 published）→ 200 + 谱系与提交者入库
  const lin3 = await upload({
    presetId: PRESET_A,
    version: '1.2.0',
    tar: fixtureA.tarBuffer,
    patchYaml: fixtureA.patchYaml,
    submitToken: userSubmitToken,
    parentVersionId: rowA10pub.id,
  });
  check('非 admin 合法谱系提交成功（draft）', lin3.status === 200 && lin3.body.status === 'draft');
  const rowA12 = (
    await db
      .select()
      .from(presetVersions)
      .where(and(eq(presetVersions.presetId, PRESET_A), eq(presetVersions.version, '1.2.0')))
      .limit(1)
  )[0]!;
  check(
    '谱系与提交者入库',
    rowA12.parentVersionId === rowA10pub.id && rowA12.submittedBy === userRow.id,
  );

  // ── 7. 提交者呈现（console 审核视图数据源）──
  const list = await app.inject({ method: 'GET', url: '/api/presets', headers: auth });
  const listA = (
    list.json().presets as {
      presetId: string;
      versions: { version: string; submittedBy: string | null }[];
    }[]
  ).find((p) => p.presetId === PRESET_A)!;
  const byVer = new Map(listA.versions.map((v) => [v.version, v.submittedBy]));
  check(
    '版本列表提交者呈现（机器空 / admin 有名 / 白名单用户有名）',
    byVer.get('1.0.0') === null &&
      typeof byVer.get('1.1.0') === 'string' &&
      byVer.get('1.1.0') !== null &&
      byVer.get('1.2.0') === `验收-${USER}`,
  );

  // ── 8. 红线：422 + 无落盘/入库残留 ──
  const fixtureC = packBundle(buildBundleDir(PRESET_C, { redlineFile: true }), PRESET_C);
  const redline = await upload({
    presetId: PRESET_C,
    version: '1.0.0',
    tar: fixtureC.tarBuffer,
    patchYaml: fixtureC.patchYaml,
    machineToken,
  });
  const violations = redline.body.violations as { path: string; rule: string }[] | undefined;
  check(
    '红线命中 422 并列出违例',
    redline.status === 422 &&
      Array.isArray(violations) &&
      violations.some((v) => v.path === '.credentials.yaml'),
  );
  const rowsC = await db
    .select({ id: presetVersions.id })
    .from(presetVersions)
    .where(eq(presetVersions.presetId, PRESET_C));
  check('红线拒绝无入库残留', rowsC.length === 0);
  check('红线拒绝无落盘残留', !existsSync(bundleAbsPath(`bundles/${PRESET_C}/1.0.0.tar`)));

  // ── 9. 32 MiB 限额：413 ──
  const bigDir = mkdtempSync(join(tmpdir(), 'ent-ps-big-'));
  const bigFile = Buffer.alloc(33 * 1024 * 1024, 7);
  writeFileSync(join(bigDir, 'big.bin'), bigFile);
  writeFileSync(
    join(bigDir, 'package.json'),
    `${JSON.stringify({ name: `@local/dsh-${PRESET_D}-preset` })}\n`,
    'utf8',
  );
  writeFileSync(join(bigDir, 'cordis.patch.yml'), iifePatch(PRESET_D), 'utf8');
  const bigTarPath = `${bigDir}.tar`;
  await packTar(bigDir, bigTarPath);
  const bigUpload = await upload({
    presetId: PRESET_D,
    version: '1.0.0',
    tar: readFileSync(bigTarPath),
    patchYaml: iifePatch(PRESET_D),
    machineToken,
  });
  check(
    '超 32 MiB 拒绝 413',
    bigUpload.status === 413 && bigUpload.body.error === 'bundle_too_large',
  );
  const rowsD = await db
    .select({ id: presetVersions.id })
    .from(presetVersions)
    .where(eq(presetVersions.presetId, PRESET_D));
  check('超限无入库残留', rowsD.length === 0);
  rmSync(bigDir, { recursive: true, force: true });
  rmSync(bigTarPath, { force: true });

  // ── 10. 打包映射契约回环：上传的 bundle 经下载解包，改写与排除落地 ──
  const dl = await app.inject({
    method: 'GET',
    url: `/api/presets/${PRESET_A}/versions/1.2.0/download`,
    headers: auth,
  });
  check(
    'bundle 下载 200（tar）',
    dl.statusCode === 200 && dl.headers['content-type'] === 'application/x-tar',
  );
  const rtDir = mkdtempSync(join(tmpdir(), 'ent-ps-rt-'));
  const rtTar = join(rtDir, 'a.tar');
  writeFileSync(rtTar, dl.rawPayload);
  await extractTar(rtTar, rtDir); // shared extractTar（tar npm 包）解 ustar——跨实现兼容性实证
  rmSync(rtTar, { force: true });
  const rtPatch = readFileSync(join(rtDir, 'cordis.patch.yml'), 'utf8');
  check(
    '回环：customSkillDirs 已改写为 enterprise/presets 形态',
    rtPatch.includes("dshHomePath('enterprise', 'presets', 'verify-ps-expert', 'skills')") &&
      rtPatch.includes("'/enterprise/presets/verify-ps-expert/skills'") &&
      !rtPatch.includes('preset-bundles'),
  );
  check(
    '回环：排除清单生效（.tmp / __pycache__ / .pyc 不在包内）',
    !existsSync(join(rtDir, '.tmp')) &&
      !existsSync(join(rtDir, 'scripts', '__pycache__')) &&
      existsSync(join(rtDir, 'scripts', 'keep.py')),
  );
  check(
    '回环：包根契约（package.json + skills/）',
    existsSync(join(rtDir, 'package.json')) &&
      existsSync(join(rtDir, 'skills', 'demo', 'SKILL.md')),
  );
  rmSync(rtDir, { recursive: true, force: true });

  // ── 11. 凭据治理：列表 + 撤销 → 提交 401 ──
  const credList = await app.inject({
    method: 'GET',
    url: '/api/presets/submit-credentials/admin',
    headers: auth,
  });
  const credRows = credList.json().credentials as {
    id: string;
    username: string | null;
    status: string;
  }[];
  check(
    '凭据列表（status 派生，含铸造记录）',
    credList.statusCode === 200 &&
      credRows.some((c) => c.username === USER && c.status === 'active'),
  );
  const userCredId = credRows.find((c) => c.username === USER && c.status === 'active')!.id;
  const revoke = await app.inject({
    method: 'DELETE',
    url: `/api/presets/submit-credentials/${userCredId}`,
    headers: auth,
  });
  check('凭据撤销成功', revoke.statusCode === 200);
  const afterRevoke = await upload({
    presetId: PRESET_A,
    version: '1.3.0',
    tar: fixtureA.tarBuffer,
    patchYaml: fixtureA.patchYaml,
    submitToken: userSubmitToken,
    parentVersionId: rowA10pub.id,
  });
  check('撤销后提交 401（治理闭环）', afterRevoke.status === 401);
  const rowsA13 = await db.select().from(presetVersions).where(eq(presetVersions.version, '1.3.0'));
  check('401 无入库残留', rowsA13.length === 0);

  // ── 12. 谱系 uuid 形态校验（重新铸造——凭据仍在白名单内）──
  const userMint2 = await app.inject({
    method: 'POST',
    url: '/api/presets/submit-credentials',
    headers: { authorization: `Bearer ${userToken}` },
  });
  const badUuid = await upload({
    presetId: PRESET_A,
    version: '1.4.0',
    tar: fixtureA.tarBuffer,
    patchYaml: fixtureA.patchYaml,
    submitToken: userMint2.json().token as string,
    parentVersionId: 'not-a-uuid',
  });
  check(
    '谱系非 uuid 形态 400',
    badUuid.status === 400 && badUuid.body.error === 'parent_version_invalid',
  );
  const rowsA14 = await db.select().from(presetVersions).where(eq(presetVersions.version, '1.4.0'));
  check('谱系拒绝无入库残留', rowsA14.length === 0);
} finally {
  // ── 清理（共享 DB 精确还原）──
  try {
    const vers = await db
      .select({ bundlePath: presetVersions.bundlePath })
      .from(presetVersions)
      .where(inArray(presetVersions.presetId, TEST_PRESETS));
    for (const v of vers) rmSync(bundleAbsPath(v.bundlePath), { force: true });
    await db.delete(presetVersions).where(inArray(presetVersions.presetId, TEST_PRESETS));
    await db.delete(presets).where(inArray(presets.presetId, TEST_PRESETS));
    await db.delete(machines).where(eq(machines.name, MACHINE_NAME));
    // 白名单还原：原先无键则删除测试写入行
    if (prevAllowlist[0]) {
      await db
        .update(settings)
        .set({ value: prevAllowlist[0].value })
        .where(eq(settings.key, 'preset_submit_allowlist'));
    } else {
      await db.delete(settings).where(eq(settings.key, 'preset_submit_allowlist'));
    }
    // 测试账号（sessions 先删——外键；submit_credentials 随账号级联）
    const testAccounts = await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(inArray(accounts.username, [USER, USER_NOGR]));
    if (testAccounts.length > 0) {
      await db.delete(sessions).where(
        inArray(
          sessions.accountId,
          testAccounts.map((a) => a.id),
        ),
      );
      await db.delete(accounts).where(
        inArray(
          accounts.id,
          testAccounts.map((a) => a.id),
        ),
      );
    }
    // admin 铸造行回收：快照外 = 本运行铸造（泄漏修复——admin 为共享真账号）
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
  } catch {
    console.error('注意：部分测试数据清理失败，可执行 cleanup-residue.ts 收尾。');
  }
  await app.close();
}

console.log(process.exitCode ? '\n存在失败项' : '\n全部通过');
