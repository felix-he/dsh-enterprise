// 装配包透视批次验收：组成推导（插件清单/裁剪清单/版本锚/文件树）+ 文件预览
// （文本/二进制/超限/404）+ 路径穿越拒绝本质断言（非 200 且无目录外内容，不绑具体拒绝码）
// + 非 admin 403 + withdrawn 可透视 + 历史版本（登记时零新元数据）可透视
// 模式同 verify:governance：真实 server 进程（TEST_PORT 3998）+ app.inject；真实 DB（.env DATABASE_URL）
// 用法：pnpm verify:artifact-visibility
import '../src/env.js';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildArtifact, packTar, resolveTrimPlaceholders } from '@dsh-enterprise/shared';
import { db } from '../src/db/index.js';
import { accounts, artifacts, machines, sessions } from '../src/db/schema.js';
import { buildApp } from '../src/app.js';
import { bundleAbsPath, dataDir } from '../src/presets/bundle-store.js';
import { applyMigrations } from './apply-migrations.js';

const results: string[] = [];
const check = (name: string, cond: boolean) => {
  results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}`);
  if (!cond) process.exitCode = 1;
};

const TEST_PORT = 3998;
const SERVER_URL = `http://127.0.0.1:${TEST_PORT}`;
const ARTIFACT_ID = 'ent-verify-vis';
// 历史登记形态（新布局 enterprise/，构建时未注入插件目录且无 desktopVersion 锚）与现代形态双版本对照
const V_HIST = '9.9.1-hist';
const V_VIS = '9.9.2-vis';
const DESKTOP_V = '9.8.7-test';
const MACHINE_NAME = 'verify-vis';
const USER_NAME = 'verify-vis-user';
const SENTINEL_NAME = 'verify-vis-sentinel.tmp';
const SENTINEL_SECRET = 'VIS-SENTINEL-SECRET-do-not-leak';
const repoRoot = join(import.meta.dirname, '../../..');
const pluginsDir = mkdtempSync(join(tmpdir(), 'ent-vis-plugins-'));

await applyMigrations(); // 幂等

const app = await buildApp();
await app.listen({ host: '127.0.0.1', port: TEST_PORT });

try {
  // ── 准备：admin / machine / 构建夹具（插件集 + trim 源数据）──
  const login = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username: process.env.ADMIN_USERNAME!, password: process.env.ADMIN_PASSWORD! },
  });
  const auth = { authorization: `Bearer ${login.json().token as string}` };

  const mk = await app.inject({
    method: 'POST',
    url: '/api/machines',
    headers: auth,
    payload: { name: MACHINE_NAME },
  });
  const machineHeaders = {
    'x-machine-token': mk.json().token as string,
    'content-type': 'multipart/form-data; boundary=---------------------------b',
  };

  // 构建链同构（与 build-artifact.ts 一致做占位符解析——trim 断言以解析后的条目为对照源）
  const rawTrim = JSON.parse(
    readFileSync(join(repoRoot, 'packages', 'server', 'config', 'trim-profile.json'), 'utf8'),
  );
  const trim = resolveTrimPlaceholders(rawTrim, { SERVER_URL });

  // 插件夹具：两个含 package.json 的插件包（组成断言的对照集）
  for (const [name, version] of [
    ['vis-plug-a', '1.2.3'],
    ['vis-plug-b', '0.0.1'],
  ] as const) {
    mkdirSync(join(pluginsDir, name), { recursive: true });
    writeFileSync(
      join(pluginsDir, name, 'package.json'),
      `${JSON.stringify({ name: `@local/${name}`, version, private: true }, null, 2)}\n`,
      'utf8',
    );
  }

  // 登记夹具构建：现代形态可注入预览行为夹具（超 256 KiB 文本 + 二进制）
  async function registerArtifact(
    version: string,
    opts?: { pluginsDir?: string; desktopVersion?: string; extraFiles?: boolean },
  ): Promise<number> {
    const buildDir = mkdtempSync(join(tmpdir(), 'ent-vis-build-'));
    buildArtifact(
      buildDir,
      trim,
      { artifactId: ARTIFACT_ID, version, desktopVersion: opts?.desktopVersion },
      { pluginsDir: opts?.pluginsDir },
    );
    if (opts?.extraFiles) {
      mkdirSync(join(buildDir, 'fxt'), { recursive: true });
      writeFileSync(join(buildDir, 'fxt', 'big.txt'), 'x'.repeat(300 * 1024), 'utf8');
      writeFileSync(
        join(buildDir, 'fxt', 'logo.bin'),
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff, 0xfe]),
      );
    }
    const tarPath = `${buildDir}.tar`;
    await packTar(buildDir, tarPath);
    rmSync(buildDir, { recursive: true, force: true });
    const res = await app.inject({
      method: 'POST',
      url: '/api/artifacts',
      headers: machineHeaders,
      payload: Buffer.concat([
        Buffer.from(
          `-----------------------------b\r\nContent-Disposition: form-data; name="meta"\r\n\r\n{"artifactId":"${ARTIFACT_ID}","version":"${version}","desktopVersion":${opts?.desktopVersion ? `"${opts.desktopVersion}"` : 'null'}}\r\n-----------------------------b\r\nContent-Disposition: form-data; name="bundle"; filename="a.tar"\r\nContent-Type: application/octet-stream\r\n\r\n`,
        ),
        readFileSync(tarPath),
        Buffer.from('\r\n-----------------------------b--\r\n'),
      ]),
    });
    rmSync(tarPath, { force: true });
    return res.statusCode;
  }

  check('准备 历史形态版本登记（无插件/无版本锚）', (await registerArtifact(V_HIST)) === 200);
  check(
    '准备 现代形态版本登记（插件 + 版本锚 + 预览夹具）',
    (await registerArtifact(V_VIS, { pluginsDir, desktopVersion: DESKTOP_V, extraFiles: true })) ===
      200,
  );

  // ── 1. 历史版本可透视（登记时零新元数据，推导仅依赖已存储产物）──
  const histComp = await app.inject({
    method: 'GET',
    url: `/api/artifacts/${ARTIFACT_ID}/${V_HIST}/composition`,
    headers: auth,
  });
  const histJson = histComp.json() as {
    plugins: unknown[];
    desktopVersion: string | null;
    trims: unknown;
    files: { path: string }[];
  };
  check(
    '历史版本组成可透视（插件空清单、desktopVersion null 容忍）',
    histComp.statusCode === 200 &&
      histJson.plugins.length === 0 &&
      histJson.desktopVersion === null,
  );
  check(
    '历史版本裁剪清单与 trim-profile 一致（disable 与 config 逐条）',
    JSON.stringify(histJson.trims) === JSON.stringify(trim.patches),
  );
  check(
    '历史版本文件树以签名 manifest 为源（含 trim-profile.json）',
    histJson.files.some((f) => f.path === 'trim-profile.json'),
  );

  // ── 2. 现代形态组成正确性（对照构建产物）──
  const comp = await app.inject({
    method: 'GET',
    url: `/api/artifacts/${ARTIFACT_ID}/${V_VIS}/composition`,
    headers: auth,
  });
  const cj = comp.json() as {
    plugins: { name: string; version: string }[];
    trims: unknown;
    desktopVersion: string | null;
    files: { path: string }[];
  };
  check(
    '插件清单与构建产物一致（名称 + 版本，确定性排序）',
    comp.statusCode === 200 &&
      JSON.stringify(cj.plugins) ===
        JSON.stringify([
          { name: 'vis-plug-a', version: '1.2.3' },
          { name: 'vis-plug-b', version: '0.0.1' },
        ]),
  );
  check(
    '裁剪清单与 trim-profile 一致（含占位符解析后的遥测端点）',
    JSON.stringify(cj.trims) === JSON.stringify(trim.patches),
  );
  check('desktopVersion 版本锚呈现', cj.desktopVersion === DESKTOP_V);
  check(
    '文件树含插件包与预览夹具（manifest 权威源）',
    cj.files.some((f) => f.path === 'enterprise/plugins/vis-plug-a/package.json') &&
      cj.files.some((f) => f.path === 'fxt/big.txt') &&
      cj.files.some((f) => f.path === 'fxt/logo.bin'),
  );

  // ── 3. 文件预览（文本内容 / 二进制与超限仅元信息 / 404）──
  const preview = (path: string) =>
    app.inject({
      method: 'GET',
      url: `/api/artifacts/${ARTIFACT_ID}/${V_VIS}/preview?path=${encodeURIComponent(path)}`,
      headers: auth,
    });

  const trimProfile = await preview('trim-profile.json');
  const trimProfileJson = trimProfile.json() as { content?: string };
  let trimFromPreview: { patches?: unknown[] } | null = null;
  try {
    trimFromPreview = JSON.parse(trimProfileJson.content ?? '') as { patches?: unknown[] };
  } catch {
    trimFromPreview = null;
  }
  check(
    '文本预览返回内容（trim-profile.json 与登记裁剪一致）',
    trimProfile.statusCode === 200 &&
      typeof trimProfileJson.content === 'string' &&
      Array.isArray(trimFromPreview?.patches) &&
      JSON.stringify(trimFromPreview!.patches) === JSON.stringify(trim.patches),
  );
  const bm = await preview('build-manifest.json');
  const bmJson = bm.json() as { content?: string };
  check(
    '文本预览（json 扩展名）返回内容',
    bm.statusCode === 200 && (bmJson.content ?? '').includes(ARTIFACT_ID),
  );

  const bin = await preview('fxt/logo.bin');
  const binJson = bin.json() as { content?: string; sha256?: string; size?: number };
  check(
    '二进制仅元信息（content 字段不返回，sha256/size 呈现）',
    bin.statusCode === 200 &&
      binJson.content === undefined &&
      typeof binJson.sha256 === 'string' &&
      binJson.size === 11,
  );
  const big = await preview('fxt/big.txt');
  const bigJson = big.json() as { content?: string; size?: number };
  check(
    '超 256 KiB 文本仅元信息',
    big.statusCode === 200 && bigJson.content === undefined && bigJson.size === 300 * 1024,
  );
  const noFile = await preview('fxt/no-such.txt');
  check('文件不存在 404', noFile.statusCode === 404);

  // ── 4. 路径穿越拒绝（本质断言：非 200 且无目录外内容泄露，不绑具体拒绝码）──
  // 哨兵 = DATA_DIR 顶层的 verify 专用文件（穿越 3 级可达）；仓库根 .env 为第二哨兵（存在与否均断言非 200）
  writeFileSync(join(dataDir(), SENTINEL_NAME), SENTINEL_SECRET, 'utf8');
  // 探针直接拼 URL（不经 encodeURIComponent）：未编码 ../、%2f 编码变体、反斜杠、绝对路径、中段穿越全覆盖
  const probes = [
    '../../../verify-vis-sentinel.tmp',
    '..%2f..%2f..%2fverify-vis-sentinel.tmp',
    '../../../../.env',
    '..\\..\\.env',
    '/abs/x',
    'profiles/../../package.json',
  ];
  for (const p of probes) {
    const res = await app.inject({
      method: 'GET',
      url: `/api/artifacts/${ARTIFACT_ID}/${V_VIS}/preview?path=${p}`,
      headers: auth,
    });
    const body = res.body ?? '';
    check(
      `穿越拒绝（${p}）：非 200 且响应无目录外内容`,
      res.statusCode !== 200 &&
        !body.includes(SENTINEL_SECRET) &&
        !body.includes('DATABASE_URL') &&
        !body.includes('postgres'),
    );
  }
  rmSync(join(dataDir(), SENTINEL_NAME), { force: true });

  // ── 5. 权限：非 admin 403 / 未认证 401 ──
  await app.inject({
    method: 'POST',
    url: '/api/admin/accounts',
    headers: auth,
    payload: { username: USER_NAME, password: 'vis-pass-123' },
  });
  const userLogin = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username: USER_NAME, password: 'vis-pass-123' },
  });
  const userAuth = { authorization: `Bearer ${userLogin.json().token as string}` };
  const userComp = await app.inject({
    method: 'GET',
    url: `/api/artifacts/${ARTIFACT_ID}/${V_VIS}/composition`,
    headers: userAuth,
  });
  check('非 admin 调组成端点 403', userComp.statusCode === 403);
  const userPv = await app.inject({
    method: 'GET',
    url: `/api/artifacts/${ARTIFACT_ID}/${V_VIS}/preview?path=build-manifest.json`,
    headers: userAuth,
  });
  check('非 admin 调预览端点 403', userPv.statusCode === 403);
  const anon = await app.inject({
    method: 'GET',
    url: `/api/artifacts/${ARTIFACT_ID}/${V_VIS}/composition`,
  });
  check('未认证 401', anon.statusCode === 401);

  // ── 6. withdrawn 可透视（撤回后审计）──
  const wd = await app.inject({
    method: 'POST',
    url: `/api/artifacts/${ARTIFACT_ID}/${V_VIS}/withdraw`,
    headers: auth,
  });
  const wdComp = await app.inject({
    method: 'GET',
    url: `/api/artifacts/${ARTIFACT_ID}/${V_VIS}/composition`,
    headers: auth,
  });
  const wdJson = wdComp.json() as { plugins: unknown[] };
  check(
    'withdrawn 版本组成仍可透视（撤回后审计）',
    wd.statusCode === 200 && wdComp.statusCode === 200 && wdJson.plugins.length === 2,
  );
  const wdPv = await app.inject({
    method: 'GET',
    url: `/api/artifacts/${ARTIFACT_ID}/${V_VIS}/preview?path=build-manifest.json`,
    headers: auth,
  });
  check(
    'withdrawn 版本预览仍可用（审计下钻）',
    wdPv.statusCode === 200 && (wdPv.json() as { content?: string }).content !== undefined,
  );

  // ── 7. 404：不存在的 artifactId@version ──
  const nf = await app.inject({
    method: 'GET',
    url: `/api/artifacts/${ARTIFACT_ID}/0.0.0-nosuch/composition`,
    headers: auth,
  });
  check('不存在的 artifactId@version 组成透视 404', nf.statusCode === 404);
} finally {
  // 清理：DB 先行（幂等三查），文件尽力。
  // 【纪律】verify 与真机共享 DATA_DIR：只删 verify 自建实体（按精确路径/DB 行），禁止目录级越界删除
  try {
    const arts = await db.select().from(artifacts).where(eq(artifacts.artifactId, ARTIFACT_ID));
    await db.delete(artifacts).where(eq(artifacts.artifactId, ARTIFACT_ID));
    for (const a of arts) {
      rmSync(bundleAbsPath(a.bundlePath), { force: true });
      rmSync(join(dataDir(), 'artifacts', ARTIFACT_ID, a.version), {
        recursive: true,
        force: true,
      });
    }
    await db.delete(machines).where(eq(machines.name, MACHINE_NAME));
    const userRows = await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(eq(accounts.username, USER_NAME));
    for (const u of userRows) {
      await db.delete(sessions).where(eq(sessions.accountId, u.id));
      await db.delete(accounts).where(eq(accounts.id, u.id));
    }
  } catch {
    console.error(
      '注意：部分测试数据清理失败，可执行 pnpm --filter @dsh-enterprise/server exec tsx scripts/cleanup-residue.ts 收尾。',
    );
  }
  rmSync(join(dataDir(), SENTINEL_NAME), { force: true });
  rmSync(pluginsDir, { recursive: true, force: true });
  await app.close();
}

console.log(results.join('\n'));
console.log(process.exitCode ? '\n存在失败项' : '\n全部通过');
