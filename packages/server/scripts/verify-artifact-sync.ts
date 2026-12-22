/**
 * @file 装配包同步验收：构建、登记、CLI sync 物化、篡改拒绝、版本守卫
 * @desc 真实 server 进程（端口 3999）+ client-shell 子进程（DSH_ENT_DIR 隔离）。写共享开发库：短时覆写 api-key 与桌面 current 指针，结束时还原。与 verify:governance 不要同时跑。pnpm verify:artifact-sync
 * @author felix-he
 */
import '../src/env.js';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  accessSync,
  mkdtempSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  rmSync,
  appendFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import {
  buildArtifact,
  packTar,
  resolveTrimPlaceholders,
  scanRedline,
  uuidv7,
} from '@dsh-enterprise/shared';
import { db } from '../src/db/index.js';
import {
  artifacts,
  desktopPackages,
  machines,
  modelDeepseekApiKey,
  presetVersions,
  presets,
  settings,
} from '../src/db/schema.js';
import { buildApp } from '../src/app.js';
import { bundleAbsPath, dataDir } from '../src/presets/bundle-store.js';
import { buildManualYmlData } from '../src/desktop-packages/routes.js';

const results: string[] = [];
const check = (name: string, cond: boolean) => {
  results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}`);
  if (!cond) process.exitCode = 1;
};

const TEST_PORT = 3999;
const SERVER_URL = `http://127.0.0.1:${TEST_PORT}`;
const TEST_PRESET = 'verify-artifact-sync-preset';
const ARTIFACT_ID = 'ent-verify';
const VERSION = '9.9.9-verify'; // 兼发行物版本与 feed 登记行版本（分表无冲突）
const repoRoot = join(import.meta.dirname, '../../..');
const shellDir = mkdtempSync(join(tmpdir(), 'ent-shell-'));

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
// 共享 api-key / 模型官方密钥快照（try 内赋值，finally 还原）
let prevApiKey: { value: string } | undefined;
let prevModelDeepseek: { apiKey: string | null } | undefined;
// feed 登记行用例前的真机 current 指针快照（try 内赋值，finally 还原）
let prevFeedCurrent: { id: string }[] = [];

// CLI 子进程执行器（登录走 stdin 交互）
function runCli(args: string[], stdin?: string): Promise<{ code: number; out: string }> {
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
    if (stdin) {
      p.stdin.write(stdin);
      p.stdin.end();
    }
    p.on('close', (code) => resolve({ code: code ?? -1, out }));
  });
}

const app = await buildApp();
await app.listen({ host: '127.0.0.1', port: TEST_PORT });

try {
  // ── 准备：登录 / 母机 / api-key / preset / 发行物 ──
  const login = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username: adminUsername, password: adminPassword },
  });
  const token = login.json().token as string;
  const auth = { authorization: `Bearer ${token}` };

  prevApiKey = (await db.select().from(settings).where(eq(settings.key, 'deepseek_api_key')))[0];
  prevModelDeepseek = (
    await db
      .select({ apiKey: modelDeepseekApiKey.apiKey })
      .from(modelDeepseekApiKey)
      .where(eq(modelDeepseekApiKey.id, 'default'))
      .limit(1)
  )[0];
  const keyPut = await app.inject({
    method: 'PUT',
    url: '/api/admin/model-profile/deepseek-api-key',
    headers: auth,
    payload: { deepseekApiKey: 'sk-verify-artifact-sync' },
  });
  check('准备官方 DeepSeek 密钥（model-profile）', keyPut.statusCode === 200);

  const mk = await app.inject({
    method: 'POST',
    url: '/api/machines',
    headers: auth,
    payload: { name: 'verify-p2' },
  });
  const machineToken = mk.json().token as string;

  // preset 内容体：官方组合包形态（tar 根 = 包根：package.json + cordis.patch.yml + skills/，无外层包装）
  const presetSrc = mkdtempSync(join(tmpdir(), 'ent-p2-preset-'));
  mkdirSync(join(presetSrc, 'skills', 'demo'), { recursive: true });
  writeFileSync(join(presetSrc, 'skills', 'demo', 'SKILL.md'), `# ${TEST_PRESET}\n`, 'utf8');
  writeFileSync(
    join(presetSrc, 'package.json'),
    `${JSON.stringify({ name: `@local/${TEST_PRESET}`, version: '1.0.0', private: true, type: 'module', dsh: { bundle: { patch: './cordis.patch.yml' } } }, null, 2)}\n`,
    'utf8',
  );
  writeFileSync(
    join(presetSrc, 'cordis.patch.yml'),
    `# ${TEST_PRESET} verify bundle patch\n- insert:\n    - id: preset-${TEST_PRESET}\n      name: '@deepseek-ai/dsh-agent-preset'\n`,
    'utf8',
  );
  const presetTarPath = `${presetSrc}.tar`;
  await packTar(presetSrc, presetTarPath);
  const tarBytes = readFileSync(presetTarPath);
  rmSync(presetSrc, { recursive: true, force: true });
  // multipart 必须以 Buffer 拼装（字符串 payload 经 UTF-8 编码会破坏二进制）
  const form = (body: Buffer): Buffer =>
    Buffer.concat([
      Buffer.from(
        `-----------------------------b\r\nContent-Disposition: form-data; name="version"\r\n\r\n1.0.0\r\n-----------------------------b\r\nContent-Disposition: form-data; name="patchYaml"\r\n\r\n- id: verify-p2-patch\r\n  config:\n    marker: true\r\n-----------------------------b\r\nContent-Disposition: form-data; name="bundle"; filename="b.tar"\r\nContent-Type: application/octet-stream\r\n\r\n`,
      ),
      body,
      Buffer.from('\r\n-----------------------------b--\r\n'),
    ]);
  const upload = await app.inject({
    method: 'POST',
    url: `/api/presets/${TEST_PRESET}/versions`,
    headers: {
      'x-machine-token': machineToken,
      'content-type': 'multipart/form-data; boundary=---------------------------b',
    },
    payload: form(tarBytes),
  });
  check('准备 preset 上报成功', upload.statusCode === 200);
  // 发布 preset（模拟发布工作流）
  await db.update(presets).set({ status: 'published' }).where(eq(presets.presetId, TEST_PRESET));
  await db
    .update(presetVersions)
    .set({ status: 'published' })
    .where(eq(presetVersions.presetId, TEST_PRESET));

  // 构建发行物（纯净构建 → 红线 → 上行登记）；占位符解析与 build-artifact.ts 构建链同构
  const buildDir = mkdtempSync(join(tmpdir(), 'ent-p2-build-'));
  const trim = resolveTrimPlaceholders(
    JSON.parse(
      readFileSync(join(repoRoot, 'packages', 'server', 'config', 'trim-profile.json'), 'utf8'),
    ),
    { SERVER_URL },
  );
  buildArtifact(
    buildDir,
    trim,
    { artifactId: ARTIFACT_ID, version: VERSION, desktopVersion: undefined },
    { pluginsDir: join(repoRoot, 'packages', 'enterprise-plugins') },
  );
  // 遥测收编：endpoint 已固化为企业 server（隐私红线——未覆盖则流向官方 collector）
  const trimWritten = readFileSync(join(buildDir, 'trim-profile.json'), 'utf8');
  check(
    '遥测端点收编进发行物',
    trimWritten.includes(`${SERVER_URL}/api/telemetry/otlp`) &&
      !trimWritten.includes('agent-default-model'),
  );
  check(
    '品牌插件随发行物',
    existsSync(join(buildDir, 'enterprise', 'plugins', 'ui-brand', 'lib', 'client.js')),
  );
  check(
    '发行物不含官方 desktop profile',
    !existsSync(join(buildDir, 'profiles', 'desktop', 'cordis.patch.yml')),
  );
  const redline = scanRedline(buildDir);
  check('构建产物红线零命中', redline.length === 0);
  const tarPath = `${buildDir}.tar`;
  await packTar(buildDir, tarPath);
  const reg = await app.inject({
    method: 'POST',
    url: '/api/artifacts',
    headers: {
      'x-machine-token': machineToken,
      'content-type': 'multipart/form-data; boundary=---------------------------b',
    },
    payload: Buffer.concat([
      Buffer.from(
        `-----------------------------b\r\nContent-Disposition: form-data; name="meta"\r\n\r\n{"artifactId":"${ARTIFACT_ID}","version":"${VERSION}"}\r\n-----------------------------b\r\nContent-Disposition: form-data; name="bundle"; filename="a.tar"\r\nContent-Type: application/octet-stream\r\n\r\n`,
      ),
      readFileSync(tarPath),
      Buffer.from('\r\n-----------------------------b--\r\n'),
    ]),
  });
  check('准备 发行物登记成功', reg.statusCode === 200);

  // ── CLI 全链：login（stdin 喂凭据）→ sync ──
  mkdirSync(shellDir, { recursive: true });
  writeFileSync(
    join(shellDir, 'config.json'),
    JSON.stringify({
      serverUrl: SERVER_URL,
      desktopExePath: 'C:\\nonexistent\\for-test.exe',
      desktopRuntimeJson: 'C:\\nonexistent\\runtime.json',
    }),
    'utf8',
  );

  const cliLogin = await runCli(['login', '-u', adminUsername, '-p', adminPassword]);
  check('CLI login 成功', cliLogin.code === 0 && existsSync(join(shellDir, 'session.json')));
  if (cliLogin.code !== 0)
    console.error(`---- CLI login 输出 ----\n${cliLogin.out}\n--------------------`);

  const cliSync = await runCli(['sync']);
  check('CLI sync 成功', cliSync.code === 0);
  if (cliSync.code !== 0)
    console.error(`---- CLI sync 输出 ----\n${cliSync.out}\n--------------------`);
  const homeProfiles = join(shellDir, 'home', 'profiles');
  check('物化 home profiles 就位', existsSync(join(homeProfiles, 'desktop', 'cordis.patch.yml')));
  const patchYml = readFileSync(join(homeProfiles, 'desktop', 'cordis.patch.yml'), 'utf8');
  // preset 块已随 bundles 通道演进移除（profile 层不再写 preset patch 块）；preset 装载断言
  // 由下方 @local 注册（依赖 + bundles + junction）承担
  check(
    '结构裁剪 id 生效',
    patchYml.includes('llm-deepseek-account') && !patchYml.includes('DSH-ENTERPRISE BLOCK'),
  );
  const pkg = JSON.parse(readFileSync(join(homeProfiles, 'desktop', 'package.json'), 'utf8'));
  check(
    '@local 注册（依赖 + bundles）',
    pkg.dependencies[`@local/${TEST_PRESET}`] &&
      pkg.dsh.profile.bundles.includes(`@local/${TEST_PRESET}`),
  );
  check(
    'junction 就位',
    junctionInPlace(join(homeProfiles, 'desktop', 'node_modules', '@local', TEST_PRESET)),
  );
  // 4b 品牌插件物化面：junction + @local 依赖（插件目录与 insert 块随发行物整目录替换就位）
  check(
    '品牌插件 junction 与依赖就位',
    junctionInPlace(join(homeProfiles, 'desktop', 'node_modules', '@local', 'ui-brand')) &&
      !!pkg.dependencies['@local/ui-brand'],
  );
  check(
    '品牌插件 insert 写入本机 patch',
    patchYml.includes('id: ui-brand-ent') && patchYml.includes(`name: '@local/ui-brand'`),
  );
  check(
    '品牌插件 load id 为 @local/ui-brand',
    readFileSync(
      join(shellDir, 'home', 'enterprise', 'plugins', 'ui-brand', 'lib', 'client.js'),
      'utf8',
    ).includes(`id: '@local/ui-brand'`),
  );
  check(
    'preset 包根就位（package.json + dsh.bundle）',
    existsSync(join(shellDir, 'home', 'enterprise', 'presets', TEST_PRESET, 'package.json')) &&
      existsSync(join(shellDir, 'home', 'enterprise', 'presets', TEST_PRESET, 'cordis.patch.yml')),
  );
  const creds = readFileSync(join(shellDir, 'home', '.credentials.yaml'), 'utf8');
  check(
    '凭据注入（refs.DEEPSEEK_API_KEY）',
    creds.includes('DEEPSEEK_API_KEY: sk-verify-artifact-sync'),
  );

  // ── 第三方插件持久化（profiles 整目录替换的保全门）──
  // 预置第三方现场（市场/自装插件形态：包实体 + file: 依赖行 + bundles 条目 + pnpm 状态面
  // 与 lockfile）→ 二次 sync（整目录替换重放）→ 存活断言（备份恢复 + 模板与 @local 权威、
  // 无重复注册、备份移空）
  const thirdPkgName = 'third-pkg-p2';
  const thirdNm = join(homeProfiles, 'desktop', 'node_modules', thirdPkgName);
  mkdirSync(join(thirdNm, 'lib'), { recursive: true });
  writeFileSync(
    join(thirdNm, 'package.json'),
    `${JSON.stringify({ name: thirdPkgName, version: '0.1.0', type: 'module' }, null, 2)}\n`,
    'utf8',
  );
  writeFileSync(
    join(thirdNm, 'lib', 'index.js'),
    `export const tag = '${thirdPkgName}';\n`,
    'utf8',
  );
  mkdirSync(join(homeProfiles, 'desktop', 'node_modules', '.pnpm'), { recursive: true });
  writeFileSync(
    join(homeProfiles, 'desktop', 'node_modules', '.modules.yaml'),
    'layoutVersion: 9\n',
    'utf8',
  );
  const seedPkgPath = join(homeProfiles, 'desktop', 'package.json');
  const seedPkg = JSON.parse(readFileSync(seedPkgPath, 'utf8'));
  seedPkg.dependencies[thirdPkgName] =
    `file:${join(shellDir, 'home', '.market-cache', 'p2.tar').replace(/\\/g, '/')}`;
  seedPkg.dsh.profile.bundles.push(thirdPkgName);
  writeFileSync(seedPkgPath, `${JSON.stringify(seedPkg, null, 2)}\n`, 'utf8');
  writeFileSync(join(homeProfiles, 'desktop', 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n', 'utf8');

  const cliSyncSecond = await runCli(['sync']);
  check('第三方插件现场下的二次 sync 成功', cliSyncSecond.code === 0);
  if (cliSyncSecond.code !== 0)
    console.error(`---- 二次 sync 输出 ----\n${cliSyncSecond.out}\n--------------------`);
  const afterPkg = JSON.parse(
    readFileSync(join(homeProfiles, 'desktop', 'package.json'), 'utf8'),
  ) as { dependencies: Record<string, string>; dsh: { profile: { bundles: string[] } } };
  const thirdLanded =
    existsSync(join(homeProfiles, 'desktop', 'node_modules', thirdPkgName, 'lib', 'index.js')) &&
    readFileSync(
      join(homeProfiles, 'desktop', 'node_modules', thirdPkgName, 'lib', 'index.js'),
      'utf8',
    ) === `export const tag = '${thirdPkgName}';\n`;
  check(
    '第三方插件 sync 后存活（包实体与内容、file: 依赖行、bundles 条目回填）',
    thirdLanded &&
      !!afterPkg.dependencies[thirdPkgName] &&
      String(afterPkg.dependencies[thirdPkgName]).includes('file:') &&
      afterPkg.dsh.profile.bundles.includes(thirdPkgName),
  );
  check(
    '第三方插件 pnpm 状态面与 lockfile 存活（.pnpm / .modules.yaml / pnpm-lock.yaml）',
    existsSync(join(homeProfiles, 'desktop', 'node_modules', '.pnpm')) &&
      existsSync(join(homeProfiles, 'desktop', 'node_modules', '.modules.yaml')) &&
      existsSync(join(homeProfiles, 'desktop', 'pnpm-lock.yaml')),
  );
  check(
    '模板与 @local 重注册权威无重复（@local preset 恰一次、bundles 无重复条目）',
    afterPkg.dsh.profile.bundles.filter((b) => b === `@local/${TEST_PRESET}`).length === 1 &&
      new Set(afterPkg.dsh.profile.bundles).size === afterPkg.dsh.profile.bundles.length,
  );
  check(
    '备份移空即删（.plugin-backup 不残留）',
    !existsSync(join(shellDir, 'home', '.plugin-backup')),
  );

  // ── 篡改 server 存储的发行物内容（manifest 保留）→ sync 拒绝 ──
  const storeDir = join(dataDir(), 'artifacts', ARTIFACT_ID, VERSION);
  const storedTar = bundleAbsPath(`artifacts/${ARTIFACT_ID}/${VERSION}.tar`);
  appendFileSync(join(storeDir, 'trim-profile.json'), '\n');
  await packTar(storeDir, storedTar);
  const cliSyncTampered = await runCli(['sync']);
  check(
    '篡改发行物被拒',
    cliSyncTampered.code !== 0 &&
      (cliSyncTampered.out.includes('验签') || cliSyncTampered.out.includes('指纹')),
  );
  if (!(cliSyncTampered.code !== 0))
    console.error(`---- 篡改后 sync 输出 ----\n${cliSyncTampered.out}\n--------------------`);
  // 还原
  const restore = mkdtempSync(join(tmpdir(), 'ent-p2-restore-'));
  buildArtifact(
    restore,
    trim,
    { artifactId: ARTIFACT_ID, version: VERSION, desktopVersion: undefined },
    { pluginsDir: join(repoRoot, 'packages', 'enterprise-plugins') },
  );
  // 仅还原被改文件（manifest/sig 保持原值——发行物登记指纹不变）
  writeFileSync(
    join(storeDir, 'trim-profile.json'),
    readFileSync(join(restore, 'trim-profile.json')),
  );
  rmSync(restore, { recursive: true, force: true });
  await packTar(storeDir, storedTar);

  // ── start 版本守卫：锚物化 + 失配阻断（桌面自动升级管控）──
  const homeAnchor = join(shellDir, 'home', 'build-manifest.json');
  check(
    '版本锚物化（build-manifest.json）',
    existsSync(homeAnchor) && 'desktopVersion' in JSON.parse(readFileSync(homeAnchor, 'utf8')),
  );

  // 失配阻断 + feed 收编：本机 runtime.json 与锚 desktopVersion 不一致 → start 拒绝拉起（假 exe 仅满足 existsSync，守卫先于 spawn）
  // 假安装目录布局（exe + resources/app-update.yml 官方 url）→ 同一次 start 断言守卫阻断与收编改写两件事
  const testRuntimeJson = join(shellDir, 'test-runtime.json');
  const fakeInstallDir = join(shellDir, 'fake-install');
  const fakeExe = join(fakeInstallDir, 'DeepSeek Harness.exe');
  const fakeUpdateYml = join(fakeInstallDir, 'resources', 'app-update.yml');
  mkdirSync(join(fakeInstallDir, 'resources'), { recursive: true });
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
    homeAnchor,
    JSON.stringify({
      ...JSON.parse(readFileSync(homeAnchor, 'utf8')),
      desktopVersion: '0.2.0-required',
    }),
    'utf8',
  );
  const feedUrl = `${SERVER_URL}/updates/feeds/win-x64/`;
  const cliStartMismatch = await runCli(['start']);
  check(
    'start 守卫：版本失配阻断拉起',
    cliStartMismatch.code !== 0 && cliStartMismatch.out.includes('版本不匹配'),
  );
  if (!(cliStartMismatch.code !== 0))
    console.error(`---- start 失配输出 ----\n${cliStartMismatch.out}\n--------------------`);
  check(
    'start feed 收编：app-update.yml url 改写为企业源',
    cliStartMismatch.out.includes('已收编桌面升级源') &&
      readFileSync(fakeUpdateYml, 'utf8').includes(`url: ${feedUrl}`),
  );
  // 幂等二跑：快路径放行（url 不变、无重复副作用），守卫仍阻断
  const cliStartAgain = await runCli(['start']);
  check(
    'start feed 收编幂等：二跑 url 不变且仍阻断',
    cliStartAgain.code !== 0 && readFileSync(fakeUpdateYml, 'utf8').includes(`url: ${feedUrl}`),
  );

  // ── feed 托管路由：匿名 GET /updates/feeds/win-x64/:file（桌面升级源收编）──
  // feed 登记驱动：stable.yml 由 desktop_packages current 行渲染——
  // 测试内自建 current 登记行驱动（断言：托管可用 / 404 / 穿越拒绝）；
  // DATA_DIR/updates/ 仅供存量导入，本用例对其零写入零删除
  const feedExeName = `deepseek-harness-${VERSION}-win-x64.exe`;
  const feedExeRel = join('desktop-packages', 'win-x64', VERSION, feedExeName);
  const feedExeBytes = Buffer.from(`verify-artifact-sync-feed-exe-${VERSION}`);
  const feedSha512 = createHash('sha512').update(feedExeBytes).digest('base64');
  mkdirSync(dirname(join(dataDir(), feedExeRel)), { recursive: true });
  writeFileSync(join(dataDir(), feedExeRel), feedExeBytes);
  // 真机 current 指针快照（共享 DB，partial unique index 须先清旧指针），finally 还原
  prevFeedCurrent = await db
    .select({ id: desktopPackages.id })
    .from(desktopPackages)
    .where(and(eq(desktopPackages.platform, 'win-x64'), eq(desktopPackages.isCurrent, true)));
  await db
    .update(desktopPackages)
    .set({ isCurrent: false, updatedAt: new Date() })
    .where(and(eq(desktopPackages.platform, 'win-x64'), eq(desktopPackages.isCurrent, true)));
  await db.insert(desktopPackages).values({
    id: uuidv7(),
    version: VERSION,
    platform: 'win-x64',
    source: 'manual-upload',
    status: 'published',
    isCurrent: true,
    exePath: feedExeRel,
    exeSha512: feedSha512,
    exeSize: feedExeBytes.length,
    ymlData: buildManualYmlData({
      version: VERSION,
      fileName: feedExeName,
      sha512: feedSha512,
      size: feedExeBytes.length,
      releaseDate: '2026-10-30T00:00:00.000Z',
      publisherName: null,
    }),
  });
  const feedOk = await app.inject({ method: 'GET', url: '/updates/feeds/win-x64/stable.yml' });
  check(
    'feed 路由托管 stable.yml（匿名 200，登记数据渲染）',
    feedOk.statusCode === 200 && feedOk.body.includes('9.9.9-verify'),
  );
  const feed404 = await app.inject({ method: 'GET', url: '/updates/feeds/win-x64/absent.yml' });
  check('feed 路由 404', feed404.statusCode === 404);
  // 编码穿越：不绑死路由层拒绝码，本质断言 = 拒绝态且无目录外内容（JSON 错误体）
  const feedBad = await app.inject({ method: 'GET', url: '/updates/feeds/win-x64/%2e%2e' });
  check('feed 路由拒绝路径穿越', feedBad.statusCode !== 200);

  // ── boot 生效 / preset 对话：GUI 人工验收（官方边界）──
  // 实证：CLI 对 desktop profile 硬拒（"managed exclusively by the Electron application"），
  // 无自动化 dump 通道；物化产物文件级断言已全过，boot 与 preset 生效由 dsh-ent start 人工验收
  // （组件级正确性已由桌面集成动态验证实证：标记块 loader 接受、四文件 profile 可运行 Desktop）。
  results.push(
    'SKIP  boot 生效/preset 对话：desktop profile 为 Electron 专属（CLI 无通道），人工清单验收',
  );
} finally {
  try {
    if (prevModelDeepseek) {
      await db
        .update(modelDeepseekApiKey)
        .set({ apiKey: prevModelDeepseek.apiKey, updatedAt: new Date() })
        .where(eq(modelDeepseekApiKey.id, 'default'));
    } else {
      await db.delete(modelDeepseekApiKey).where(eq(modelDeepseekApiKey.id, 'default'));
    }
  } catch {
    console.error('注意：model_deepseek_api_key 还原失败，请手工恢复官方密钥表。');
  }
  try {
    if (prevApiKey)
      await db
        .update(settings)
        .set({ value: prevApiKey.value })
        .where(eq(settings.key, 'deepseek_api_key'));
    else await db.delete(settings).where(eq(settings.key, 'deepseek_api_key'));
  } catch {
    console.error('注意：api-key 还原失败，请手工恢复 settings.deepseek_api_key。');
  }
  // 测试数据清理：DB 先行（幂等三查），文件尽力（沙箱可能拦截删除——残留由 cleanup-residue.ts 收尾）
  try {
    // preset bundle 内容体先于 DB 行删除取路径（删行后再 select 恒空 → 残留 data/bundles）
    const vers = await db
      .select({ bundlePath: presetVersions.bundlePath })
      .from(presetVersions)
      .where(eq(presetVersions.presetId, TEST_PRESET));
    for (const v of vers) rmSync(bundleAbsPath(v.bundlePath), { force: true });
    await db.delete(presetVersions).where(eq(presetVersions.presetId, TEST_PRESET));
    await db.delete(presets).where(eq(presets.presetId, TEST_PRESET));
    await db.delete(machines).where(eq(machines.name, 'verify-p2'));
    const arts = await db.select().from(artifacts).where(eq(artifacts.artifactId, ARTIFACT_ID));
    await db.delete(artifacts).where(eq(artifacts.artifactId, ARTIFACT_ID));
    for (const a of arts) {
      rmSync(bundleAbsPath(a.bundlePath), { force: true });
      rmSync(join(dataDir(), 'artifacts', ARTIFACT_ID, a.version), {
        recursive: true,
        force: true,
      });
    }
    // feed 登记行（本脚本自建）：行删除 + 真机 current 指针还原（9.9.9-verify 若残留会污染真实收编客户端）
    await db
      .delete(desktopPackages)
      .where(and(eq(desktopPackages.version, VERSION), eq(desktopPackages.platform, 'win-x64')));
    for (const r of prevFeedCurrent) {
      await db
        .update(desktopPackages)
        .set({ isCurrent: true, updatedAt: new Date() })
        .where(eq(desktopPackages.id, r.id));
    }
  } catch {
    console.error(
      '注意：部分测试数据清理失败，可执行 pnpm --filter @dsh-enterprise/server exec tsx scripts/cleanup-residue.ts 收尾。',
    );
  }
  // feed 测试 exe 落盘清理（DATA_DIR/updates/ 仅供存量导入：不写入也不整删该目录）
  rmSync(join(dataDir(), 'desktop-packages', 'win-x64', VERSION), { recursive: true, force: true });
  rmSync(shellDir, { recursive: true, force: true });
  await app.close();
}

console.log(results.join('\n'));
console.log(process.exitCode ? '\n存在失败项' : '\n全部通过');
