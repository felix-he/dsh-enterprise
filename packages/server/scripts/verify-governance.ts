/**
 * @file 治理验收：发布与禁用、发行物撤回、账号、个人副本、控制台托管
 * @desc 真实 server 进程（端口 3999）+ client-shell 子进程。写共享开发库，结束时清理自建行。与 verify:artifact-sync 不要同时跑。控制台托管看 packages/console-next/dist，未构建则跳过。pnpm verify:governance
 * @author felix-he
 */
import '../src/env.js';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  accessSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { and, eq, sql } from 'drizzle-orm';
import { buildArtifact, packTar, resolveTrimPlaceholders, uuidv7 } from '@dsh-enterprise/shared';
import { db } from '../src/db/index.js';
import {
  accounts,
  artifacts,
  desktopPackages,
  machines,
  presetVersions,
  presets,
  sessions,
  telemetryEvents,
  userCopies,
} from '../src/db/schema.js';
import { buildApp } from '../src/app.js';
import { bundleAbsPath, dataDir } from '../src/presets/bundle-store.js';
import { copyAbsPath } from '../src/copies/store.js';
import { buildManualYmlData } from '../src/desktop-packages/routes.js';
import { applyMigrations } from './apply-migrations.js';

const results: string[] = [];
const check = (name: string, cond: boolean) => {
  results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}`);
  if (!cond) process.exitCode = 1;
};

const TEST_PORT = 3999;
const SERVER_URL = `http://127.0.0.1:${TEST_PORT}`;
const TEST_PRESET = 'verify-governance-preset';
const ART = { A: '8.8.8-a', B: '8.8.9-b', C: '7.7.7-c' };
const ARTIFACT_ID = 'ent-verify3';
const FEED_DESKTOP = '0.2.0-rc.9';
const USER_NAME = 'verify-p3-user';
const repoRoot = join(import.meta.dirname, '../../..');
const shellDir = mkdtempSync(join(tmpdir(), 'ent-shell-3-'));

// junction 就位断言：部分机器存在安全软件「窗口期」——node CreateFile 型 stat（existsSync/lstat）
// 对 reparse point 返回 ENOENT，而 junction 实际已在 OS 层就位（枚举与 GetFileAttributes 可见，
// DSH 运行时装载不受影响）；故用 readdir 枚举 + accessSync（GetFileAttributes 型）反映 OS 真相
const junctionInPlace = (p: string): boolean => {
  try {
    accessSync(p);
    return readdirSync(dirname(p)).includes(basename(p));
  } catch {
    return false;
  }
};

const adminUsername = process.env.ADMIN_USERNAME!;
const adminPassword = process.env.ADMIN_PASSWORD!;
// feed-status 用例（current 登记行驱动）：行 id 与用例前真机 current 指针快照（try 内赋值，finally 还原）
let feedRowId = '';
let prevFeedCurrent: { id: string }[] = [];

function runCli(args: string[]): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const p = spawn(
      process.execPath,
      [
        join(repoRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs'),
        'packages/client-shell/src/index.ts',
        ...args,
      ],
      {
        cwd: repoRoot,
        env: { ...process.env, DSH_ENT_DIR: shellDir },
        stdio: ['pipe', 'pipe', 'pipe'],
      },
    );
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('error', (err) => {
      out += `\n[spawn error] ${err.message}`;
      resolve({ code: -1, out });
    });
    p.on('close', (code) => resolve({ code: code ?? -1, out }));
  });
}

// multipart 拼装（preset 版本上报）
const presetForm = (version: string, tar: Buffer): Buffer =>
  Buffer.concat([
    Buffer.from(
      `-----------------------------b\r\nContent-Disposition: form-data; name="version"\r\n\r\n${version}\r\n-----------------------------b\r\nContent-Disposition: form-data; name="patchYaml"\r\n\r\n- id: verify-p3-patch-${version}\r\n  config:\r\n    marker: true\r\n-----------------------------b\r\nContent-Disposition: form-data; name="bundle"; filename="b.tar"\r\nContent-Type: application/octet-stream\r\n\r\n`,
    ),
    tar,
    Buffer.from('\r\n-----------------------------b--\r\n'),
  ]);

async function buildPresetTar(version: string): Promise<Buffer> {
  const src = mkdtempSync(join(tmpdir(), 'ent-p3-preset-'));
  mkdirSync(join(src, 'skills', 'demo'), { recursive: true });
  writeFileSync(join(src, 'skills', 'demo', 'SKILL.md'), `# ${TEST_PRESET} ${version}\n`, 'utf8');
  writeFileSync(
    join(src, 'package.json'),
    `${JSON.stringify({ name: `@local/${TEST_PRESET}`, version, private: true, type: 'module', dsh: { bundle: { patch: './cordis.patch.yml' } } }, null, 2)}\n`,
    'utf8',
  );
  writeFileSync(
    join(src, 'cordis.patch.yml'),
    `- insert:\n    - id: preset-${TEST_PRESET}\n      name: '@deepseek-ai/dsh-agent-preset'\n`,
    'utf8',
  );
  const tarPath = `${src}.tar`;
  await packTar(src, tarPath);
  rmSync(src, { recursive: true, force: true });
  return readFileSync(tarPath);
}

await applyMigrations(); // 幂等（0002 accounts.disabled_at 等）

const app = await buildApp();
await app.listen({ host: '127.0.0.1', port: TEST_PORT });

try {
  // ── 准备：admin / machine / preset 双版本 / user 账号 ──
  const login = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username: adminUsername, password: adminPassword },
  });
  const token = login.json().token as string;
  const auth = { authorization: `Bearer ${token}` };

  const mk = await app.inject({
    method: 'POST',
    url: '/api/machines',
    headers: auth,
    payload: { name: 'verify-p3' },
  });
  const machineToken = mk.json().token as string;
  const machineHeaders = {
    'x-machine-token': machineToken,
    'content-type': 'multipart/form-data; boundary=---------------------------b',
  };

  for (const v of ['1.0.0', '1.1.0']) {
    const tar = await buildPresetTar(v);
    const up = await app.inject({
      method: 'POST',
      url: `/api/presets/${TEST_PRESET}/versions`,
      headers: machineHeaders,
      payload: presetForm(v, tar),
    });
    check(`准备 preset ${v} 上报成功`, up.statusCode === 200);
  }

  // ── 1. 发布工作流 + entitlement 版本级过滤 ──
  let ent = await app.inject({ method: 'GET', url: '/api/entitlement', headers: auth });
  check(
    '发布前 entitlement 不含 draft preset',
    !(ent.json().presets as { presetId: string }[]).some((p) => p.presetId === TEST_PRESET),
  );

  const pub = await app.inject({
    method: 'POST',
    url: `/api/presets/${TEST_PRESET}/versions/1.0.0/publish`,
    headers: auth,
  });
  check(
    '发布 1.0.0 成功（preset 联动 published）',
    pub.statusCode === 200 && pub.json().status === 'published',
  );

  ent = await app.inject({ method: 'GET', url: '/api/entitlement', headers: auth });
  let entVersions = (ent.json().presets as { presetId: string; version: string }[]).filter(
    (p) => p.presetId === TEST_PRESET,
  );
  check(
    '发布后 entitlement 只含 published 版本（1.1.0 draft 不下发）',
    entVersions.length === 1 && entVersions[0]?.version === '1.0.0',
  );

  const pubAgain = await app.inject({
    method: 'POST',
    url: `/api/presets/${TEST_PRESET}/versions/1.0.0/publish`,
    headers: auth,
  });
  check(
    '重复 publish 幂等放行',
    pubAgain.statusCode === 200 && pubAgain.json().idempotent === true,
  );

  const pub11 = await app.inject({
    method: 'POST',
    url: `/api/presets/${TEST_PRESET}/versions/1.1.0/publish`,
    headers: auth,
  });
  check('发布 1.1.0 成功', pub11.statusCode === 200);
  ent = await app.inject({ method: 'GET', url: '/api/entitlement', headers: auth });
  entVersions = (ent.json().presets as { presetId: string; version: string }[]).filter(
    (p) => p.presetId === TEST_PRESET,
  );
  check(
    '1.1.0 发布后 entitlement 切换至最新版本（单版本语义）',
    entVersions.length === 1 && entVersions[0]?.version === '1.1.0',
  );

  // ── 2. 禁用/启用 ──
  const dis = await app.inject({
    method: 'POST',
    url: `/api/presets/${TEST_PRESET}/disable`,
    headers: auth,
  });
  check('禁用成功', dis.statusCode === 200);
  ent = await app.inject({ method: 'GET', url: '/api/entitlement', headers: auth });
  check(
    '禁用后 entitlement 立即剔除',
    !(ent.json().presets as { presetId: string }[]).some((p) => p.presetId === TEST_PRESET),
  );
  const disAgain = await app.inject({
    method: 'POST',
    url: `/api/presets/${TEST_PRESET}/disable`,
    headers: auth,
  });
  check(
    '重复 disable 幂等放行',
    disAgain.statusCode === 200 && disAgain.json().idempotent === true,
  );
  const dis404 = await app.inject({
    method: 'POST',
    url: '/api/presets/no-such-preset/disable',
    headers: auth,
  });
  check('disable 不存在 preset → 404', dis404.statusCode === 404);

  const en = await app.inject({
    method: 'POST',
    url: `/api/presets/${TEST_PRESET}/enable`,
    headers: auth,
  });
  check('enable 恢复 published', en.statusCode === 200 && en.json().status === 'published');
  ent = await app.inject({ method: 'GET', url: '/api/entitlement', headers: auth });
  entVersions = (ent.json().presets as { presetId: string; version: string }[]).filter(
    (p) => p.presetId === TEST_PRESET,
  );
  check(
    '恢复后 entitlement 仅最新 published 版本（1.1.0；权益清单协议的每 preset 单版本语义）',
    entVersions.length === 1 && entVersions[0]?.version === '1.1.0',
  );

  // draft preset 直接 enable → 400（不可绕过审核）
  const draftPresetId = `${TEST_PRESET}-draft`;
  {
    const tar = await buildPresetTar('1.0.0');
    await app.inject({
      method: 'POST',
      url: `/api/presets/${draftPresetId}/versions`,
      headers: machineHeaders,
      payload: presetForm('1.0.0', tar),
    });
  }
  const enDraft = await app.inject({
    method: 'POST',
    url: `/api/presets/${draftPresetId}/enable`,
    headers: auth,
  });
  check('draft preset 直接 enable 被拒（400）', enDraft.statusCode === 400);

  // ── 3. 发行物撤回 + latest 指针切换 ──
  const rawTrim = JSON.parse(
    readFileSync(join(repoRoot, 'packages', 'server', 'config', 'trim-profile.json'), 'utf8'),
  );
  // 构建链同构：与 build-artifact.ts 一致做占位符解析（${SERVER_URL} 固化进发行物）
  const trim = resolveTrimPlaceholders(rawTrim, { SERVER_URL });
  check(
    'trim v5：product-analytics 解禁 + 遥测端点收编占位符存在',
    !rawTrim.patches.some(
      (p: { id: string; action: string }) => p.id === 'product-analytics' && p.action === 'disable',
    ) &&
      trim.patches.find((p: { id: string }) => p.id === 'desktop-product-telemetry')?.config
        ?.endpoint === `${SERVER_URL}/api/telemetry/otlp`,
  );
  async function registerArtifact(version: string, desktopVersion: string | null): Promise<number> {
    const buildDir = mkdtempSync(join(tmpdir(), 'ent-p3-build-'));
    buildArtifact(buildDir, trim, {
      artifactId: ARTIFACT_ID,
      version,
      desktopVersion: desktopVersion ?? undefined,
    });
    const tarPath = `${buildDir}.tar`;
    await packTar(buildDir, tarPath);
    rmSync(buildDir, { recursive: true, force: true });
    const res = await app.inject({
      method: 'POST',
      url: '/api/artifacts',
      headers: machineHeaders,
      payload: Buffer.concat([
        Buffer.from(
          `-----------------------------b\r\nContent-Disposition: form-data; name="meta"\r\n\r\n{"artifactId":"${ARTIFACT_ID}","version":"${version}","desktopVersion":${desktopVersion ? `"${desktopVersion}"` : 'null'}}\r\n-----------------------------b\r\nContent-Disposition: form-data; name="bundle"; filename="a.tar"\r\nContent-Type: application/octet-stream\r\n\r\n`,
        ),
        readFileSync(tarPath),
        Buffer.from('\r\n-----------------------------b--\r\n'),
      ]),
    });
    rmSync(tarPath, { force: true });
    return res.statusCode;
  }

  check('准备 发行物 A 登记', (await registerArtifact(ART.A, null)) === 200);
  check('准备 发行物 B 登记', (await registerArtifact(ART.B, null)) === 200);
  ent = await app.inject({ method: 'GET', url: '/api/entitlement', headers: auth });
  check('entitlement latest 指针 = B（最新 registered）', ent.json().artifact?.version === ART.B);

  const wd = await app.inject({
    method: 'POST',
    url: `/api/artifacts/${ARTIFACT_ID}/${ART.B}/withdraw`,
    headers: auth,
  });
  check('撤回 B 成功', wd.statusCode === 200 && wd.json().status === 'withdrawn');
  ent = await app.inject({ method: 'GET', url: '/api/entitlement', headers: auth });
  check('撤回后 latest 指针切换至 A', ent.json().artifact?.version === ART.A);
  const wdAgain = await app.inject({
    method: 'POST',
    url: `/api/artifacts/${ARTIFACT_ID}/${ART.B}/withdraw`,
    headers: auth,
  });
  check('重复 withdraw 幂等放行', wdAgain.statusCode === 200 && wdAgain.json().idempotent === true);
  const dlWithdrawn = await app.inject({
    method: 'GET',
    url: `/api/artifacts/${ARTIFACT_ID}/${ART.B}/download`,
    headers: auth,
  });
  check('已撤回发行物下载被拒（404）', dlWithdrawn.statusCode === 404);

  // ── 4. feed-status 三态全覆盖（feed 登记驱动：feedVersion = current 登记行版本）──
  // 测试内自建 current 登记行驱动三态（行版本切换），
  // DATA_DIR/updates/ 零写入（仅供存量导入）；真机 current 指针快照还原
  check(
    '准备 发行物 C 登记（带 desktopVersion）',
    (await registerArtifact(ART.C, FEED_DESKTOP)) === 200,
  );
  const feedStatus = async () =>
    (await app.inject({ method: 'GET', url: '/api/admin/feed-status', headers: auth })).json();
  const feedExeName = `deepseek-harness-${FEED_DESKTOP}-win-x64.exe`;
  const feedExeRel = join('desktop-packages', 'win-x64', FEED_DESKTOP, feedExeName);
  const feedExeBytes = Buffer.from(`verify-governance-feed-exe-${FEED_DESKTOP}`);
  const feedSha512 = createHash('sha512').update(feedExeBytes).digest('base64');
  mkdirSync(dirname(join(dataDir(), feedExeRel)), { recursive: true });
  writeFileSync(join(dataDir(), feedExeRel), feedExeBytes);
  prevFeedCurrent = await db
    .select({ id: desktopPackages.id })
    .from(desktopPackages)
    .where(and(eq(desktopPackages.platform, 'win-x64'), eq(desktopPackages.isCurrent, true)));
  await db
    .update(desktopPackages)
    .set({ isCurrent: false, updatedAt: new Date() })
    .where(and(eq(desktopPackages.platform, 'win-x64'), eq(desktopPackages.isCurrent, true)));
  feedRowId = uuidv7();
  const setFeedVersion = async (version: string): Promise<void> => {
    await db
      .update(desktopPackages)
      .set({ version, updatedAt: new Date() })
      .where(eq(desktopPackages.id, feedRowId));
  };
  await db.insert(desktopPackages).values({
    id: feedRowId,
    version: FEED_DESKTOP,
    platform: 'win-x64',
    source: 'manual-upload',
    status: 'published',
    isCurrent: true,
    exePath: feedExeRel,
    exeSha512: feedSha512,
    exeSize: feedExeBytes.length,
    ymlData: buildManualYmlData({
      version: FEED_DESKTOP,
      fileName: feedExeName,
      sha512: feedSha512,
      size: feedExeBytes.length,
      releaseDate: '2026-10-30T00:00:00.000Z',
      publisherName: null,
    }),
  });
  check(
    'feed-status ok（current 行版本 == 最新发行物 desktopVersion）',
    (await feedStatus()).state === 'ok',
  );
  await setFeedVersion('0.2.0-rc.10');
  const ahead = await feedStatus();
  check(
    'feed-status ahead（feed 先行 = 合法发版窗口）',
    ahead.state === 'ahead' && ahead.feedVersion === '0.2.0-rc.10',
  );
  await setFeedVersion('0.2.0-rc.8');
  const behind = await feedStatus();
  check(
    'feed-status behind（危险序：发行物先行）',
    behind.state === 'behind' && behind.artifactDesktopVersion === FEED_DESKTOP,
  );
  await db.delete(desktopPackages).where(eq(desktopPackages.id, feedRowId));
  const unavailable = await feedStatus();
  check(
    'feed-status available:false（无 current 行）',
    unavailable.available === false && unavailable.state === 'unknown',
  );
  const feedAnon = await app.inject({ method: 'GET', url: '/updates/feeds/win-x64/stable.yml' });
  check('feed 路由 404（current 行已删除还原）', feedAnon.statusCode === 404);
  const feedStatusDenied = await app.inject({ method: 'GET', url: '/api/admin/feed-status' });
  check('feed-status 需 admin（未认证 401）', feedStatusDenied.statusCode === 401);

  // ── 4b. 遥测出口：OTLP 接收 + admin 查询 ──
  const VERIFY_DEVICE = 'verify-p3-device';
  const otlpPayload = {
    resourceLogs: [
      {
        resource: {
          attributes: [
            { key: 'service.name', value: { stringValue: 'deepseek-harness-desktop' } },
            { key: 'service.version', value: { stringValue: '0.2.0-rc.2' } },
          ],
        },
        scopeLogs: [
          {
            scope: { name: '@deepseek-ai/dsh-host-product-telemetry-otel', version: '0.2.0-rc.2' },
            logRecords: [
              {
                timeUnixNano: '1761400000000000000',
                severityText: 'INFO',
                body: { stringValue: 'msg_submit' },
                attributes: [
                  { key: 'device_id', value: { stringValue: VERIFY_DEVICE } },
                  { key: 'msg_type', value: { stringValue: 'default' } },
                  { key: 'duration_ms', value: { intValue: '42' } },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
  const otlpRes = await app.inject({
    method: 'POST',
    url: '/api/telemetry/otlp',
    payload: otlpPayload,
  });
  check('OTLP 接收 200（匿名端点）', otlpRes.statusCode === 200);
  const otlpBad = await app.inject({
    method: 'POST',
    url: '/api/telemetry/otlp',
    payload: { foo: 1 },
  });
  check('OTLP 非法结构 400', otlpBad.statusCode === 400);

  const evRes = await app.inject({
    method: 'GET',
    url: '/api/admin/telemetry/events?limit=10',
    headers: auth,
  });
  const evRows = evRes.json().events as {
    body: string | null;
    attributes: Record<string, unknown> | null;
    serviceName: string | null;
  }[];
  const verifyEvent = evRows.find((e) => e.attributes?.device_id === VERIFY_DEVICE);
  check(
    '遥测事件落库可查（body/属性/服务标识展开）',
    evRes.statusCode === 200 &&
      verifyEvent?.body === 'msg_submit' &&
      verifyEvent.attributes?.msg_type === 'default' &&
      verifyEvent.attributes?.duration_ms === 42 &&
      verifyEvent.serviceName === 'deepseek-harness-desktop',
  );
  const evDenied = await app.inject({ method: 'GET', url: '/api/admin/telemetry/events' });
  check('遥测查询需 admin（未认证 401）', evDenied.statusCode === 401);

  // ── 5. 账号管理 CRUD ──
  const createUser = await app.inject({
    method: 'POST',
    url: '/api/admin/accounts',
    headers: auth,
    payload: { username: USER_NAME, password: 'p3-pass-123' },
  });
  check('创建账号成功', createUser.statusCode === 200);
  const userId = createUser.json().id as string;
  const listAccounts = await app.inject({
    method: 'GET',
    url: '/api/admin/accounts',
    headers: auth,
  });
  const userRow = (
    listAccounts.json().accounts as { username: string; role: string; disabled: boolean }[]
  ).find((a) => a.username === USER_NAME);
  check('role 缺省为 user（非 admin 不可自产生）', userRow?.role === 'user');

  const userLogin = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username: USER_NAME, password: 'p3-pass-123' },
  });
  const userToken = userLogin.json().token as string;
  const userAuth = { authorization: `Bearer ${userToken}` };
  check('user 登录成功', userLogin.statusCode === 200);

  const disableUser = await app.inject({
    method: 'POST',
    url: `/api/admin/accounts/${userId}/disable`,
    headers: auth,
  });
  check('禁用账号成功', disableUser.statusCode === 200);
  const meAfterDisable = await app.inject({
    method: 'GET',
    url: '/api/auth/me',
    headers: userAuth,
  });
  check('禁用后现有会话立即失效', meAfterDisable.statusCode === 401);
  const loginDisabled = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username: USER_NAME, password: 'p3-pass-123' },
  });
  check('禁用账号登录被拒', loginDisabled.statusCode === 401);

  await app.inject({ method: 'POST', url: `/api/admin/accounts/${userId}/enable`, headers: auth });
  const relogin = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username: USER_NAME, password: 'p3-pass-123' },
  });
  check('启用后登录恢复', relogin.statusCode === 200);

  await app.inject({
    method: 'POST',
    url: `/api/admin/accounts/${userId}/reset-password`,
    headers: auth,
    payload: { password: 'p3-newpass-456' },
  });
  const oldPwdLogin = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username: USER_NAME, password: 'p3-pass-123' },
  });
  const newPwdLogin = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username: USER_NAME, password: 'p3-newpass-456' },
  });
  check(
    '重置密码后旧密码失效、新密码可用',
    oldPwdLogin.statusCode === 401 && newPwdLogin.statusCode === 200,
  );
  const userForbidden = await app.inject({
    method: 'GET',
    url: '/api/admin/accounts',
    headers: { authorization: `Bearer ${newPwdLogin.json().token as string}` },
  });
  check('user 访问 admin 端点被拒（403）', userForbidden.statusCode === 403);

  // ── 6. entitlement kb（已登录恒有 kb 权益；无 vault 授权时 vaults 为空）──
  const entUser = await app.inject({
    method: 'GET',
    url: '/api/entitlement',
    headers: { authorization: `Bearer ${newPwdLogin.json().token as string}` },
  });
  const kbEnt = entUser.json().kb;
  check(
    'entitlement kb 无 vault 授权仍返回 kb 块且 vaults 为空',
    entUser.statusCode === 200 &&
      kbEnt !== null &&
      typeof kbEnt.credentialRef === 'string' &&
      Array.isArray(kbEnt.toolPatch?.vaults) &&
      kbEnt.toolPatch.vaults.length === 0,
  );

  // ── 7. CLI start 收编回归（轻量：伪造 home 锚 + fake 安装目录，失配阻断 + feed 收编）──
  const testRuntimeJson = join(shellDir, 'test-runtime.json');
  const fakeInstallDir = join(shellDir, 'fake-install');
  const fakeExe = join(fakeInstallDir, 'DeepSeek Harness.exe');
  const fakeUpdateYml = join(fakeInstallDir, 'resources', 'app-update.yml');
  mkdirSync(join(fakeInstallDir, 'resources'), { recursive: true });
  mkdirSync(join(shellDir, 'home'), { recursive: true });
  writeFileSync(testRuntimeJson, JSON.stringify({ desktopVersion: '1.0.0-test' }), 'utf8');
  writeFileSync(fakeExe, '', 'utf8');
  writeFileSync(
    fakeUpdateYml,
    'provider: generic\nurl: https://download.deepseek.com/dsh-desk/feeds/win-x64/\nchannel: stable\n',
    'utf8',
  );
  writeFileSync(
    join(shellDir, 'config.json'),
    JSON.stringify({
      serverUrl: SERVER_URL,
      desktopExePath: fakeExe,
      desktopRuntimeJson: testRuntimeJson,
    }),
    'utf8',
  );
  writeFileSync(
    join(shellDir, 'home', 'build-manifest.json'),
    JSON.stringify({ desktopVersion: '0.2.0-required' }),
    'utf8',
  );
  const cliStart = await runCli(['start']);
  check(
    'start 回归：版本失配阻断 + feed 收编改写不破',
    cliStart.code !== 0 &&
      cliStart.out.includes('版本不匹配') &&
      readFileSync(fakeUpdateYml, 'utf8').includes(`url: ${SERVER_URL}/updates/feeds/win-x64/`),
  );

  // ── 9. 个人副本（批次 3b）──
  // CLI sync 需 desktopVersion 匹配（latest = C，0.2.0-rc.9）；start 回归已完毕，可改写测试 runtime
  writeFileSync(testRuntimeJson, JSON.stringify({ desktopVersion: FEED_DESKTOP }), 'utf8');

  const COPY_ID = `copy-${TEST_PRESET}`;
  const createCopy = await app.inject({
    method: 'POST',
    url: '/api/copies',
    headers: auth,
    payload: { presetId: TEST_PRESET },
  });
  check(
    '创建副本成功（源 = 最新 published 版本）',
    createCopy.statusCode === 200 &&
      createCopy.json().copyId === COPY_ID &&
      createCopy.json().sourceVersion === '1.1.0',
  );
  ent = await app.inject({ method: 'GET', url: '/api/entitlement', headers: auth });
  const entCopies = ent.json().copies as { copyId: string; version: string }[];
  check(
    'entitlement copies[] 含本人副本（含 patch 与下载 URL）',
    entCopies.some((c) => c.copyId === COPY_ID && c.version === '1.1.0'),
  );
  const copyAgain = await app.inject({
    method: 'POST',
    url: '/api/copies',
    headers: auth,
    payload: { presetId: TEST_PRESET },
  });
  check(
    '重复复制同源幂等覆盖（同 copyId）',
    copyAgain.statusCode === 200 && copyAgain.json().copyId === COPY_ID,
  );
  const copyList = await app.inject({ method: 'GET', url: '/api/copies', headers: auth });
  check(
    '本人副本列表含副本',
    (copyList.json().copies as { copyId: string }[]).some((c) => c.copyId === COPY_ID),
  );
  const copy404 = await app.inject({
    method: 'POST',
    url: '/api/copies',
    headers: auth,
    payload: { presetId: 'no-such' },
  });
  check('复制未发布 preset → 404', copy404.statusCode === 404);

  // 属主隔离：user 看不到 admin 的副本（列表空 + 下载 404）
  const userToken2 = (
    await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: USER_NAME, password: 'p3-newpass-456' },
    })
  ).json().token as string;
  const userCopiesList = await app.inject({
    method: 'GET',
    url: '/api/copies',
    headers: { authorization: `Bearer ${userToken2}` },
  });
  check('属主隔离：他人副本列表不可见', (userCopiesList.json().copies as unknown[]).length === 0);
  const userCopyDl = await app.inject({
    method: 'GET',
    url: `/api/copies/${COPY_ID}/download`,
    headers: { authorization: `Bearer ${userToken2}` },
  });
  check('属主隔离：他人副本下载 404', userCopyDl.statusCode === 404);

  // CLI：copy → sync 物化。装载走 bundle 自带 cordis.patch.yml 与 bundles 通道，profile 层不写 insert 块
  const cliLogin = await runCli(['login', '-u', adminUsername, '-p', adminPassword]);
  check('CLI login 成功', cliLogin.code === 0);
  const cliCopy = await runCli(['copy', TEST_PRESET]);
  check('CLI copy 命令登记副本', cliCopy.code === 0 && cliCopy.out.includes(COPY_ID));
  const cliSync = await runCli(['sync']);
  check(
    'CLI sync 成功（发行物 + preset + 副本）',
    cliSync.code === 0 && cliSync.out.includes('副本 1 个'),
  );
  const copyDir = join(shellDir, 'home', 'profiles', 'web', 'presets', COPY_ID);
  const copyJunction = join(
    shellDir,
    'home',
    'profiles',
    'desktop',
    'node_modules',
    '@local',
    COPY_ID,
  );
  const deskPkg = JSON.parse(
    readFileSync(join(shellDir, 'home', 'profiles', 'desktop', 'package.json'), 'utf8'),
  ) as {
    dependencies: Record<string, string>;
  };
  check(
    '副本物化完整（目录 + bundle patch + junction + @local 依赖）',
    existsSync(copyDir) &&
      existsSync(join(copyDir, 'package.json')) &&
      existsSync(join(copyDir, 'cordis.patch.yml')) &&
      junctionInPlace(copyJunction) &&
      deskPkg.dependencies[`@local/${COPY_ID}`] !== undefined,
  );

  // 本地优先例外：本地改动在再次 sync 后保留（零前置治理 = 本地主权）
  writeFileSync(join(copyDir, 'LOCAL-MARK'), 'kept', 'utf8');
  const cliSync2 = await runCli(['sync']);
  check(
    '副本本地优先例外：再 sync 不覆盖本地改进',
    cliSync2.code === 0 &&
      cliSync2.out.includes('本地优先保留 1') &&
      existsSync(join(copyDir, 'LOCAL-MARK')) &&
      readFileSync(join(copyDir, 'LOCAL-MARK'), 'utf8') === 'kept',
  );

  // ── 8. console 静态托管（dist 存在时；未 build 环境 SKIP）──
  const consoleDist = join(repoRoot, 'packages', 'console-next', 'dist');
  if (existsSync(consoleDist)) {
    const consoleIndex = await app.inject({ method: 'GET', url: '/console/' });
    check('console 托管 /console/ 200', consoleIndex.statusCode === 200);
    const rootRedirect = await app.inject({ method: 'GET', url: '/' });
    check(
      '根路径 302 → /console/',
      rootRedirect.statusCode === 302 && rootRedirect.headers.location === '/console/',
    );
  } else {
    results.push('SKIP  console-next dist 未构建，静态托管断言跳过');
  }
} finally {
  // 清理：DB 先行（幂等三查），文件尽力。
  // 【纪律】verify 与真机共享 DATA_DIR：只删 verify 自建实体（按精确路径/DB 行），禁止目录级 rmSync
  try {
    await db.delete(presetVersions).where(eq(presetVersions.presetId, TEST_PRESET));
    await db.delete(presets).where(eq(presets.presetId, TEST_PRESET));
    await db.delete(presetVersions).where(eq(presetVersions.presetId, `${TEST_PRESET}-draft`));
    await db.delete(presets).where(eq(presets.presetId, `${TEST_PRESET}-draft`));
    await db.delete(machines).where(eq(machines.name, 'verify-p3'));
    const userRows = await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(eq(accounts.username, USER_NAME));
    for (const u of userRows) {
      await db.delete(sessions).where(eq(sessions.accountId, u.id));
      await db.delete(accounts).where(eq(accounts.id, u.id));
    }
    const arts = await db.select().from(artifacts).where(eq(artifacts.artifactId, ARTIFACT_ID));
    await db.delete(artifacts).where(eq(artifacts.artifactId, ARTIFACT_ID));
    for (const a of arts) {
      rmSync(bundleAbsPath(a.bundlePath), { force: true });
      rmSync(join(dataDir(), 'artifacts', ARTIFACT_ID, a.version), {
        recursive: true,
        force: true,
      });
    }
    // 副本：按 DB 行精确删 tar（copies/<accountId>/ 下可能有真机其他副本，不可目录级删）
    const copyRows = await db
      .select({ bundlePath: userCopies.bundlePath })
      .from(userCopies)
      .where(eq(userCopies.sourcePresetId, TEST_PRESET));
    await db.delete(userCopies).where(eq(userCopies.sourcePresetId, TEST_PRESET));
    for (const c of copyRows) rmSync(copyAbsPath(c.bundlePath), { force: true });
    // preset bundle 内容体（上传路径 bundles/<presetId>/，DB 行清理不覆盖文件）
    rmSync(join(dataDir(), 'bundles', TEST_PRESET), { recursive: true, force: true });
    rmSync(join(dataDir(), 'bundles', `${TEST_PRESET}-draft`), { recursive: true, force: true });
    // feed-status 登记行（本脚本自建）：按行 id 删除（覆盖行版本切换的所有中间态）+ 真机 current 指针还原
    if (feedRowId) {
      await db.delete(desktopPackages).where(eq(desktopPackages.id, feedRowId));
    }
    for (const r of prevFeedCurrent) {
      await db
        .update(desktopPackages)
        .set({ isCurrent: true, updatedAt: new Date() })
        .where(eq(desktopPackages.id, r.id));
    }
    // 遥测：真机事件与 verify 共表，只删 verify 专用 device_id 的行
    await db
      .delete(telemetryEvents)
      .where(sql`${telemetryEvents.attributes} ->> 'device_id' = 'verify-p3-device'`);
  } catch {
    console.error(
      '注意：部分测试数据清理失败，可执行 pnpm --filter @dsh-enterprise/server exec tsx scripts/cleanup-residue.ts 收尾。',
    );
  }
  // feed-status 测试 exe 落盘清理（DATA_DIR/updates/ 仅供存量导入：零写入零删除）
  rmSync(join(dataDir(), 'desktop-packages', 'win-x64', FEED_DESKTOP), {
    recursive: true,
    force: true,
  });
  rmSync(shellDir, { recursive: true, force: true });
  await app.close();
}

console.log(results.join('\n'));
console.log(process.exitCode ? '\n存在失败项' : '\n全部通过');
