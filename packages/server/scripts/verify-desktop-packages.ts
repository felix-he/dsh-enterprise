// 桌面安装包管理端到端验收（检测/纳入/上传/封装/发布/回退/feed/permalink/存量导入；
// 验证扩展：entitlement 增补契约/revision 派生回归/启动器自举清单端点/场景B 下载通道/清单随回退切换）
// 模式沿用 verify:artifact-sync / verify:governance：真实 server 进程（TEST_PORT 3996）+ app.inject；差异点——
//   ① DATA_DIR 指向临时目录（本域会落盘数百 MB 假 exe/企业包 zip 并翻转 current 指针，
//     与真机 data/ 完全隔离，零接触 .dogfood/artifacts/bundles/copies/vaults/desktop-packages）；
//   ② 官方源用进程内 mock HTTP server（假官方 feed + 小假 exe，sha512 可控可破坏），
//     覆盖检测三态与下载校验失败路径，不做出站真请求；
//   ③ DB 为共享开发库（.env DATABASE_URL）：登记行全部用 *-verifydp 测试版本，finally 彻底清理，
//     真机 current 指针先快照后还原。
// 封装走真实 SEA 构建管线（首跑构建缓存约数十秒，属预期耗时）。
// 用法：pnpm verify:desktop-packages
import '../src/env.js';
import { createHash, randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq, inArray } from 'drizzle-orm';
import { unzipSync } from 'fflate';
import { uuidv7 } from '@dsh-enterprise/shared';
import { db } from '../src/db/index.js';
import { artifacts, desktopPackages } from '../src/db/schema.js';
import { buildApp } from '../src/app.js';
import { dataDir } from '../src/presets/bundle-store.js';
import {
  buildBootstrapBuffer,
  enterpriseZipFileName,
  enterpriseZipRelPath,
} from '../src/desktop-packages/package.js';
import { setGenerateArtifactOptionsForTests } from '../src/artifacts/generate-artifact.js';
import { setOfficialFeedBaseForTests } from '../src/desktop-packages/feed.js';
import { applyMigrations } from './apply-migrations.js';
import { importDesktopStock } from './import-desktop-stock.js';

const results: string[] = [];
const check = (name: string, cond: boolean): void => {
  results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}`);
  if (!cond) process.exitCode = 1;
};
const sha512b64 = (b: Buffer): string => createHash('sha512').update(b).digest('base64');

const TEST_PORT = 3996;
const SERVER_URL = `http://127.0.0.1:${TEST_PORT}`;
// 测试版本（共享 DB 防撞名：全部带 -verifydp 后缀；cleanup-residue 的 %-verify% 模式可兜底收尾）
const V_LOW = '1.0.0-verifydp'; // 手工上传（先发布、后被回退指回的旧 current）
const V_HIGH = '1.0.1-verifydp'; // 官方纳入（成功发布的 current）
const V_BAD = '1.0.2-verifydp'; // 官方纳入（坏 sha512 → failed → 重试成功）
const V_MANUAL = '2.5.0-verifydp'; // 手工上传（behind 拦截 + 手动重新封装对象）
const V_STOCK = '3.0.0-verifydp'; // 存量导入
const V_OLD = '0.9.0-verifydp'; // mock 官方旧版（检测 behind 态用，不纳入）
const ARTIFACT_ID = 'ent-verify-dp';
const ARTIFACT_DESKTOP = '2.0.0-verifydp'; // 测试发行物适配的桌面版本（发布 behind 拦截基准）
const ARTIFACT_ID2 = 'ent-verify-dp2'; // revision 派生回归用第二发行物（createdAt 晚于 ARTIFACT_ID，finally 兜底清理）
const TEST_VERSIONS = [V_LOW, V_HIGH, V_BAD, V_MANUAL, V_STOCK];
const PLATFORM = 'win-x64';

// 独立 DATA_DIR（先于一切 dataDir() 调用赋值；finally 只删该临时目录，绝不动真机 data/）
const dataRoot = mkdtempSync(join(tmpdir(), 'ent-dp-verify-'));
process.env.DATA_DIR = dataRoot;

const adminUsername = process.env.ADMIN_USERNAME!;
const adminPassword = process.env.ADMIN_PASSWORD!;
// 真机 current 指针快照（共享 DB；finally 还原——partial unique index 语义下发布换指会清旧指针）
let prevCurrent: { id: string }[] = [];
// 一键登记适配装配包场景登记行版本（响应定位；finally 精确删行兜底——正常路径已即时清理）
let adaptRegVersion: string | null = null;

// ── mock 官方 feed（进程内 HTTP server：假 stable.yml + 小假 exe；declaredSha512 可注入坏值）──
const highExe = randomBytes(256 * 1024); // V_HIGH 官方纳入用的假 exe（多处断言复用，固定引用）
interface MockFeed {
  version: string;
  fileName: string;
  exe: Buffer;
  declaredSha512: string;
  broken: boolean; // true → stable.yml 返回 500（检测失败三态）
}
let mockFeed: MockFeed = {
  version: V_HIGH,
  fileName: `deepseek-harness-${V_HIGH}-${PLATFORM}.exe`,
  exe: highExe,
  declaredSha512: '',
  broken: false,
};
mockFeed.declaredSha512 = sha512b64(mockFeed.exe);
const setMockFeed = (version: string, exe: Buffer, opts?: { declaredSha512?: string }): void => {
  mockFeed = {
    version,
    fileName: `deepseek-harness-${version}-${PLATFORM}.exe`,
    exe,
    declaredSha512: opts?.declaredSha512 ?? sha512b64(exe),
    broken: false,
  };
};
const mockYml = (): string =>
  [
    `version: ${mockFeed.version}`,
    'files:',
    `  - url: ${mockFeed.fileName}`,
    `    sha512: ${mockFeed.declaredSha512}`,
    `    size: ${mockFeed.exe.length}`,
    `path: ${mockFeed.fileName}`,
    `sha512: ${mockFeed.declaredSha512}`,
    `size: ${mockFeed.exe.length}`,
    "releaseDate: '2026-10-30T00:00:00.000Z'",
    'channel: stable',
    '',
  ].join('\n');
const mockServer = createServer((req, res) => {
  const url = req.url ?? '';
  if (url === '/feeds/win-x64/stable.yml') {
    if (mockFeed.broken) {
      res.writeHead(500, { 'content-type': 'text/plain' });
      res.end('mock official feed broken');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/yaml' });
    res.end(mockYml());
    return;
  }
  if (url === `/feeds/win-x64/${mockFeed.fileName}`) {
    res.writeHead(200, { 'content-type': 'application/octet-stream' });
    res.end(mockFeed.exe);
    return;
  }
  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('not found');
});
await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
setOfficialFeedBaseForTests(
  `http://127.0.0.1:${(mockServer.address() as AddressInfo).port}/feeds/win-x64/`,
);
// 封装烙包值指向测试 server（企业包封装契约：ENTERPRISE_SERVER_URL 每部署环境一包）
process.env.ENTERPRISE_SERVER_URL = SERVER_URL;

await applyMigrations(); // 幂等（0006 desktop_packages 等）

const app = await buildApp();
await app.listen({ host: '127.0.0.1', port: TEST_PORT });

// 轮询等待（下载/封装为后台异步任务，从列表端点观察收敛）
async function waitUntil(timeoutMs: number, pred: () => Promise<boolean>): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await pred()) return true;
    if (Date.now() > deadline) return false;
    await new Promise((r) => setTimeout(r, 400));
  }
}

// 上传 multipart 拼装（version + exe 字段；二进制必须 Buffer 拼装，同 verify:artifact-sync）
const uploadForm = (version: string, exe: Buffer): Buffer =>
  Buffer.concat([
    Buffer.from(
      `-----------------------------b\r\nContent-Disposition: form-data; name="version"\r\n\r\n${version}\r\n` +
        `-----------------------------b\r\nContent-Disposition: form-data; name="exe"; filename="fake-official-setup.exe"\r\n` +
        `Content-Type: application/x-msdownload\r\n\r\n`,
    ),
    exe,
    Buffer.from('\r\n-----------------------------b--\r\n'),
  ]);
const UPLOAD_HEADERS = {
  'content-type': 'multipart/form-data; boundary=---------------------------b',
};

// 真实 HTTP 流式下载 + sha512 实算（launcher.exe / 场景B exe 匿名通道——与 permalink 按版本下载同款纪律；
// 异常就地捕获记入结果，不让单点网络异常中断整场验收）
async function fetchStreamSha(
  url: string,
): Promise<{ status: number; bytes: number; sha: string; err: string }> {
  try {
    const res = await fetch(url);
    const hash = createHash('sha512');
    let bytes = 0;
    const reader = res.body!.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      hash.update(value);
      bytes += value.length;
    }
    return { status: res.status, bytes, sha: hash.digest('base64'), err: '' };
  } catch (err) {
    return {
      status: 0,
      bytes: 0,
      sha: '',
      err: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
    };
  }
}

// zip 结构断言：全量读入 + unzipSync filter 只解压 payload/bootstrap.json（其余大条目跳过不解压）。
// 不用 fflate Unzip 流式逐 entry 提取：本 verify 进程内（与 server/pg 事件循环交织）bootstrap
// ondata 不触发（隔离环境复现正常）——流式解析在此进程语境不可靠，须同步全量
// （与 desktop-packages.test.ts 的 unzipSync 同款确定性路径）
function scanZip(zipPath: string): { names: string[]; bootstrap: Buffer | null } {
  const names: string[] = [];
  const unzipped = unzipSync(new Uint8Array(readFileSync(zipPath)), {
    filter: (file) => {
      names.push(file.name);
      return file.name === 'payload/bootstrap.json';
    },
  });
  const b = unzipped['payload/bootstrap.json'];
  return { names, bootstrap: b ? Buffer.from(b) : null };
}

try {
  // ── 准备：登录 + 真机 current 指针快照 ──
  const login = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username: adminUsername, password: adminPassword },
  });
  const token = login.json().token as string;
  const auth = { authorization: `Bearer ${token}` };

  prevCurrent = await db
    .select({ id: desktopPackages.id })
    .from(desktopPackages)
    .where(and(eq(desktopPackages.platform, PLATFORM), eq(desktopPackages.isCurrent, true)));

  interface PkgRow {
    version: string;
    source: string;
    status: string;
    isCurrent: boolean;
    exePath: string;
    exeSha512: string;
    exeSize: number;
    ymlData: Record<string, unknown>;
    revision: number | null;
    enterprisePath: string | null;
    enterpriseSha512: string | null;
    enterpriseSize: number | null;
    enterpriseManifest?: { files?: { name: string; sha512: string; size: number }[] };
    brandingSnapshot?: { serverUrl?: string; desktopVersion?: string };
  }
  const findPkg = async (version: string): Promise<PkgRow | undefined> => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/admin/desktop-packages',
      headers: auth,
    });
    return ((res.json().packages as PkgRow[]) ?? []).find((p) => p.version === version);
  };
  const waitStatus = (version: string, status: string, timeoutMs = 30_000): Promise<boolean> =>
    waitUntil(timeoutMs, async () => (await findPkg(version))?.status === status);
  const waitPackaged = (version: string, timeoutMs = 240_000): Promise<boolean> =>
    waitUntil(timeoutMs, async () => (await findPkg(version))?.enterprisePath != null);

  // ── 0. 无 current 基线（共享库已有真机 current 时不扰动，SKIP 放行）──
  if (prevCurrent.length === 0) {
    const noYml = await app.inject({ method: 'GET', url: '/updates/feeds/win-x64/stable.yml' });
    check('feed 无 current 行 → stable.yml 404', noYml.statusCode === 404);
    const noCurrent = await app.inject({ method: 'GET', url: '/downloads/desktop/current' });
    check('permalink 无 current → 404', noCurrent.statusCode === 404);
    const noManifest = await app.inject({
      method: 'GET',
      url: '/updates/launcher/win-x64/manifest.json',
    });
    check(
      '自举清单-无 current → manifest.json 404（无可自举更新内容）',
      noManifest.statusCode === 404,
    );
  } else {
    results.push(
      `SKIP  feed/permalink/启动器清单 无 current 404 基线（共享库存在真机 current 行 ${prevCurrent.length} 条，不扰动指针；自举清单无 current 终态由 12c 确定性窗口覆盖）`,
    );
  }

  // ── 1. 官方版本检测（mock 官方源三态 + 显式版本边界）──
  const det1 = await app.inject({
    method: 'GET',
    url: '/api/admin/desktop-packages/official-latest',
    headers: auth,
  });
  check(
    '官方检测-官方单值解析（version/sha512/size/fileName）+ 无 current → can-include',
    det1.statusCode === 200 &&
      det1.json().official?.version === V_HIGH &&
      det1.json().official?.fileName === mockFeed.fileName &&
      det1.json().official?.sha512 === mockFeed.declaredSha512 &&
      det1.json().official?.size === mockFeed.exe.length &&
      // comparison 依赖无 current 前置（真机 current 存在时不作断言，指针由发布用例接管后另行覆盖）
      (prevCurrent.length > 0 ||
        (det1.json().comparison === 'can-include' && det1.json().current === null)),
  );
  mockFeed.broken = true;
  const detBroken = await app.inject({
    method: 'GET',
    url: '/api/admin/desktop-packages/official-latest',
    headers: auth,
  });
  mockFeed.broken = false;
  check(
    '官方检测-失败显式呈现（502 + error/detail，可重试不静默）',
    detBroken.statusCode === 502 &&
      String(detBroken.json().error).includes('官方升级源拉取失败') &&
      !!detBroken.json().detail,
  );
  const incBadVer = await app.inject({
    method: 'POST',
    url: '/api/admin/desktop-packages/official-include',
    headers: { ...auth, 'content-type': 'application/json' },
    payload: { version: '0.0.9-verifydp' },
  });
  check(
    '自动纳入-显式版本非最新 → 400（历史版本走手工上传）',
    incBadVer.statusCode === 400 && String(incBadVer.json().error).includes('仅支持最新版'),
  );

  // ── 2. 官方纳入下载：成功登记 → 幂等 ──
  const inc1 = await app.inject({
    method: 'POST',
    url: '/api/admin/desktop-packages/official-include',
    headers: auth,
  });
  check(
    '自动纳入-202 downloading（后台任务受理）',
    inc1.statusCode === 202 && inc1.json().status === 'downloading',
  );
  check('自动纳入-校验成功登记 pending', await waitStatus(V_HIGH, 'pending'));
  const rowHigh = await findPkg(V_HIGH);
  const highExeAbs = join(dataDir(), rowHigh?.exePath ?? '');
  check(
    '自动纳入-落盘与实测对齐（exe 文件 + sha512/size 实算 + ymlData files[].url 相对名）',
    rowHigh?.source === 'official-auto' &&
      existsSync(highExeAbs) &&
      rowHigh?.exeSha512 === sha512b64(mockFeed.exe) &&
      rowHigh?.exeSize === mockFeed.exe.length &&
      rowHigh?.ymlData?.version === V_HIGH &&
      (rowHigh?.ymlData?.files as { url?: string }[] | undefined)?.[0]?.url === mockFeed.fileName &&
      rowHigh?.ymlData?.sha512 === sha512b64(mockFeed.exe),
  );
  const incAgain = await app.inject({
    method: 'POST',
    url: '/api/admin/desktop-packages/official-include',
    headers: auth,
  });
  check(
    '自动纳入-重复纳入幂等（已登记不重复下载）',
    incAgain.statusCode === 200 &&
      incAgain.json().idempotent === true &&
      incAgain.json().status === 'pending',
  );
  // 封装触发串行化（fixture 纪律，非断言）：启动器构建期自烙版本起 launcherVersion 入构建缓存指纹——每个新版本
  // 各自重建 SEA 产物，但产物落点为共享路径（.build/setup-enterprise.exe、.build/launcher/launcher.exe）
  // 且进程内锁按版本 keyed——跨版本并发构建会互踩（Windows 下 EPERM copyfile / EBUSY unlink，实测三跑三中）。
  // 产品侧待修（build.ts 共享产物路径或全局构建锁二选一）；此处顺序等待封装收敛再触发下一个版本，
  // 断言语义不变（各上传/纳入的自动封装断言照旧覆盖），产品修复后可移除本等待。
  await waitPackaged(V_HIGH);

  // ── 3. 官方纳入 坏 sha512 → failed（无半登记）→ 可重试 ──
  const badExe = randomBytes(128 * 1024);
  setMockFeed(V_BAD, badExe, {
    declaredSha512: sha512b64(Buffer.from('wrong-sha-declared-by-official')),
  });
  const incBad = await app.inject({
    method: 'POST',
    url: '/api/admin/desktop-packages/official-include',
    headers: auth,
  });
  check('自动纳入-坏 sha512 受理（202 downloading）', incBad.statusCode === 202);
  check('自动纳入-坏 sha512 → failed 态', await waitStatus(V_BAD, 'failed'));
  const badDir = join(dataDir(), 'desktop-packages', PLATFORM, V_BAD);
  check(
    '自动纳入-失败无半登记（.part 与终名 exe 均不残留）',
    !existsSync(join(badDir, `${mockFeed.fileName}.part`)) &&
      !existsSync(join(badDir, mockFeed.fileName)),
  );
  // 修复官方声明值 → failed 复位重下（幂等三查：失败可重试）
  setMockFeed(V_BAD, badExe);
  const incRetry = await app.inject({
    method: 'POST',
    url: '/api/admin/desktop-packages/official-include',
    headers: auth,
  });
  check('自动纳入-failed 可重试（复位重下受理）', incRetry.statusCode === 202);
  check(
    '自动纳入-重试成功登记 pending + exe 落盘',
    (await waitStatus(V_BAD, 'pending')) && existsSync(join(badDir, mockFeed.fileName)),
  );
  check('企业封装-重试版自动封装完成', await waitPackaged(V_BAD));

  // ── 4. 手工上传：登记成功 / 版本冲突 409 ──
  const lowExe = Buffer.concat([randomBytes(64 * 1024), Buffer.from('verify-dp-manual-exe')]);
  const up1 = await app.inject({
    method: 'POST',
    url: '/api/admin/desktop-packages/upload',
    headers: { ...auth, ...UPLOAD_HEADERS },
    payload: uploadForm(V_LOW, lowExe),
  });
  check(
    '手工上传-登记成功（pending + 系统 sha512/size 实算返回）',
    up1.statusCode === 200 &&
      up1.json().version === V_LOW &&
      up1.json().status === 'pending' &&
      up1.json().sha512 === sha512b64(lowExe) &&
      up1.json().size === lowExe.length,
  );
  const rowLow = await findPkg(V_LOW);
  const lowExeName = `deepseek-harness-${V_LOW}-${PLATFORM}.exe`;
  check(
    '手工上传-登记结构（manual-upload + 官方命名约定落盘 + 系统生成 ymlData）',
    rowLow?.source === 'manual-upload' &&
      rowLow?.exePath === join('desktop-packages', PLATFORM, V_LOW, lowExeName) &&
      existsSync(join(dataDir(), rowLow?.exePath ?? '')) &&
      (rowLow?.ymlData?.files as { url?: string }[] | undefined)?.[0]?.url === lowExeName &&
      rowLow?.ymlData?.channel === 'stable',
  );
  // 封装触发串行化（同上注：跨版本并发构建互踩待产品修复，此处顺序收敛）
  await waitPackaged(V_LOW);
  const upDup = await app.inject({
    method: 'POST',
    url: '/api/admin/desktop-packages/upload',
    headers: { ...auth, ...UPLOAD_HEADERS },
    payload: uploadForm(V_LOW, lowExe),
  });
  check(
    '手工上传-版本冲突 409（与自动纳入共用唯一空间）',
    upDup.statusCode === 409 && String(upDup.json().error).includes('已登记'),
  );
  const manualExe = randomBytes(64 * 1024);
  const upManual = await app.inject({
    method: 'POST',
    url: '/api/admin/desktop-packages/upload',
    headers: { ...auth, ...UPLOAD_HEADERS },
    payload: uploadForm(V_MANUAL, manualExe),
  });
  check(
    '手工上传-第二个历史版本登记（behind 拦截用例原料）',
    upManual.statusCode === 200 && upManual.json().version === V_MANUAL,
  );

  // ── 5. 企业包封装：自动触发 + zip 契约 + revision 递增 ──
  check(
    '企业封装-纳入/上传后自动触发（revision=1 + 企业包落盘）',
    (await waitPackaged(V_LOW)) &&
      (await waitPackaged(V_MANUAL)) &&
      (await findPkg(V_LOW))?.revision === 1,
  );
  const rowLowPkg = await findPkg(V_LOW);
  const zipAbs = join(dataDir(), rowLowPkg?.enterprisePath ?? '');
  // manifest/brandingSnapshot 为登记行列（列表端点不回传，repackage 响应才有）——直接查 DB 行断言
  const rowLowDb = (
    await db
      .select()
      .from(desktopPackages)
      .where(and(eq(desktopPackages.version, V_LOW), eq(desktopPackages.platform, PLATFORM)))
      .limit(1)
  )[0];
  const manifest =
    (
      rowLowDb?.enterpriseManifest as {
        files?: { name: string; sha512: string; size: number }[];
      } | null
    )?.files ?? [];
  const { names: zipNames, bootstrap } = scanZip(zipAbs);
  const officialZipEntry = `payload/official/${lowExeName}`;
  check(
    '企业封装-zip 四组成部分（entry 名精确 = 契约布局）',
    zipNames.length === 4 &&
      zipNames.includes('setup.exe') &&
      zipNames.includes(officialZipEntry) &&
      zipNames.includes('payload/launcher.exe') &&
      zipNames.includes('payload/bootstrap.json'),
  );
  const officialEntry = manifest.find((f) => f.name === officialZipEntry);
  const expectedBootstrap = buildBootstrapBuffer({
    serverUrl: SERVER_URL,
    desktopVersion: V_LOW,
    officialSetupFile: lowExeName,
  });
  const manifestOk =
    manifest.length === 4 &&
    officialEntry?.sha512 === sha512b64(lowExe) &&
    officialEntry?.size === lowExe.length;
  const bootstrapOk = bootstrap != null && Buffer.compare(bootstrap!, expectedBootstrap) === 0;
  check(
    '企业封装-组成清单对齐（manifest 四条 + official 条目 sha=登记 exe + bootstrap 烙写契约）',
    manifestOk && bootstrapOk,
  );
  if (!manifestOk) {
    console.error(
      `[verify] 封装清单诊断：manifest.length=${manifest.length}，official=${JSON.stringify(officialEntry)}，期望 sha512=${sha512b64(lowExe)} size=${lowExe.length}`,
    );
  }
  if (!bootstrapOk) {
    console.error(
      `[verify] bootstrap 诊断：extracted=${bootstrap ? `${bootstrap.length}B ${bootstrap.toString('utf8')}` : 'null'}`,
    );
  }
  check(
    '企业封装-烙配置快照（serverUrl=ENTERPRISE_SERVER_URL + desktopVersion=包版本）',
    (rowLowDb?.brandingSnapshot as { serverUrl?: string; desktopVersion?: string } | null)
      ?.serverUrl === SERVER_URL &&
      (rowLowDb?.brandingSnapshot as { serverUrl?: string; desktopVersion?: string } | null)
        ?.desktopVersion === V_LOW,
  );
  check(
    '企业封装-整包摘要对齐（enterpriseSha512/Size = 落盘 zip 实算）',
    rowLowPkg?.enterpriseSha512 === sha512b64(readFileSync(zipAbs)) &&
      rowLowPkg?.enterpriseSize === statSync(zipAbs).size,
  );
  // 手动重新封装：修订号 +1 + 产物替换（旧 r1 zip 删除）
  const rep = await app.inject({
    method: 'POST',
    url: `/api/admin/desktop-packages/${V_MANUAL}/repackage`,
    headers: auth,
  });
  const rowManual = await findPkg(V_MANUAL);
  check(
    '企业封装-手动重新封装 revision 递增 + 旧产物替换',
    rep.statusCode === 200 &&
      rep.json().revision === 2 &&
      rowManual?.revision === 2 &&
      rowManual?.enterprisePath?.endsWith(enterpriseZipFileName(V_MANUAL, 2)) === true &&
      existsSync(join(dataDir(), rowManual?.enterprisePath ?? '')) &&
      !existsSync(join(dataDir(), enterpriseZipRelPath(PLATFORM, V_MANUAL, 1))),
  );

  // ── 6. 存量导入回归：假存量（yml+exe 哈希一致）→ 导入 → 幂等 → 源不动 ──
  const stockDir = join(dataDir(), 'updates', 'win-x64');
  const stockExeName = `deepseek-harness-${V_STOCK}-${PLATFORM}.exe`;
  const stockExe = randomBytes(96 * 1024);
  mkdirSync(stockDir, { recursive: true });
  writeFileSync(join(stockDir, stockExeName), stockExe);
  writeFileSync(
    join(stockDir, 'stable.yml'),
    [
      `version: ${V_STOCK}`,
      'files:',
      `  - url: ${stockExeName}`,
      `    sha512: ${sha512b64(stockExe)}`,
      `    size: ${stockExe.length}`,
      `path: ${stockExeName}`,
      `sha512: ${sha512b64(stockExe)}`,
      "releaseDate: '2026-10-30T00:00:00.000Z'",
      'channel: stable',
      '',
    ].join('\n'),
    'utf8',
  );
  const imp1 = await importDesktopStock();
  check(
    '存量导入-登记（manual-upload/pending + exe 复制 + sha/size 一致）',
    imp1.outcome === 'imported' &&
      imp1.version === V_STOCK &&
      imp1.exePath === join('desktop-packages', PLATFORM, V_STOCK, stockExeName) &&
      imp1.sha512 === sha512b64(stockExe) &&
      imp1.size === stockExe.length,
  );
  const imp2 = await importDesktopStock();
  check(
    '存量导入-二次导入幂等（已登记跳过）',
    imp2.outcome === 'skipped' && imp2.version === V_STOCK,
  );
  check(
    '存量导入-导入源目录不动（updates/win-x64 保留）',
    existsSync(join(stockDir, stockExeName)) && existsSync(join(stockDir, 'stable.yml')),
  );

  // ── 7. 发布：behind 拦截 → 未封装拦截 → 合法发布 current ──
  // 测试发行物（desktopVersion 低于 V_MANUAL、高于 V_LOW/V_HIGH——分别构造 behind 与放行）
  const artDir = join(dataDir(), 'artifacts', ARTIFACT_ID, '1.0.0');
  mkdirSync(artDir, { recursive: true });
  writeFileSync(
    join(artDir, 'build-manifest.json'),
    `${JSON.stringify({ artifactId: ARTIFACT_ID, version: '1.0.0', desktopVersion: ARTIFACT_DESKTOP }, null, 2)}\n`,
    'utf8',
  );
  await db.insert(artifacts).values({
    id: uuidv7(),
    artifactId: ARTIFACT_ID,
    version: '1.0.0',
    manifestSha256: '0'.repeat(64),
    bundlePath: `artifacts/${ARTIFACT_ID}/1.0.0.tar`,
    status: 'registered',
  });
  const pubBehind = await app.inject({
    method: 'POST',
    url: `/api/admin/desktop-packages/${V_MANUAL}/publish`,
    headers: auth,
  });
  check(
    '发布-版本适配拦截（包版本超前于发行物 desktopVersion → 409 + 中文指引，指针未动）',
    pubBehind.statusCode === 409 &&
      String(pubBehind.json().error).includes('版本适配拦截') &&
      String(pubBehind.json().error).includes(ARTIFACT_DESKTOP) &&
      (await findPkg(V_MANUAL))?.isCurrent === false,
  );
  const pubUnpackaged = await app.inject({
    method: 'POST',
    url: `/api/admin/desktop-packages/${V_STOCK}/publish`,
    headers: auth,
  });
  check(
    '发布-未封装拦截（permalink 指向企业包产物 → 409）',
    pubUnpackaged.statusCode === 409 &&
      String(pubUnpackaged.json().error).includes('尚未封装企业包'),
  );

  // ── 7a. 一键登记适配装配包闭环：拦截 → 服务端自建登记 → 同版本重发布通过 ──
  // 构建输入与 scripts/build-artifact.ts 同源（trim-profile + 真实企业插件集 + ENTERPRISE_SERVER_URL 烙值）；
  // ARTIFACT_ID 临时指向测试发行物（隔离真机 ent-distro 版本空间；fixture 1.0.0 → 自增 1.0.1）
  setGenerateArtifactOptionsForTests({ artifactId: ARTIFACT_ID });
  const regAdapt = await app.inject({
    method: 'POST',
    url: `/api/admin/desktop-packages/${V_MANUAL}/register-adapted-artifact`,
    headers: auth,
  });
  setGenerateArtifactOptionsForTests(undefined);
  const regAdaptBody = regAdapt.json() as {
    artifactId?: string;
    version?: string;
    desktopVersion?: string;
    manifestSha256?: string;
  };
  check(
    '一键登记适配装配包-登记成功（desktopVersion=被拦版本 + 版本自增 + 签名产物落盘在位）',
    regAdapt.statusCode === 200 &&
      regAdaptBody.artifactId === ARTIFACT_ID &&
      regAdaptBody.desktopVersion === V_MANUAL &&
      regAdaptBody.version === '1.0.1' &&
      typeof regAdaptBody.manifestSha256 === 'string' &&
      existsSync(
        join(
          dataDir(),
          'artifacts',
          regAdaptBody.artifactId ?? '',
          regAdaptBody.version ?? '',
          'manifest.sig',
        ),
      ),
  );
  adaptRegVersion = regAdaptBody.version ?? null;
  const pubRetry = await app.inject({
    method: 'POST',
    url: `/api/admin/desktop-packages/${V_MANUAL}/publish`,
    headers: auth,
  });
  check(
    '一键登记适配装配包-同版本重发布通过（behind 拦截解除，拦截→登记→发布闭环）',
    pubRetry.statusCode === 200 && (await findPkg(V_MANUAL))?.isCurrent === true,
  );
  // 场景内即时清理：删本次登记行，latest registered 指针恢复 fixture 行（后续 entitlement 场景确定性；finally 兜底）
  if (adaptRegVersion) {
    await db
      .delete(artifacts)
      .where(and(eq(artifacts.artifactId, ARTIFACT_ID), eq(artifacts.version, adaptRegVersion)));
  }

  const pub1 = await app.inject({
    method: 'POST',
    url: `/api/admin/desktop-packages/${V_LOW}/publish`,
    headers: auth,
  });
  check(
    '发布-合法发布 current（指针换指 + permalink 双形态响应）',
    pub1.statusCode === 200 &&
      pub1.json().isCurrent === true &&
      pub1.json().permalink?.current === '/downloads/desktop/current' &&
      pub1.json().permalink?.version === `/downloads/desktop/${V_LOW}` &&
      (await findPkg(V_LOW))?.isCurrent === true,
  );
  const pub2 = await app.inject({
    method: 'POST',
    url: `/api/admin/desktop-packages/${V_HIGH}/publish`,
    headers: auth,
  });
  check(
    '发布-再发布新版 current 切换（旧 current 置 false）',
    pub2.statusCode === 200 &&
      (await findPkg(V_HIGH))?.isCurrent === true &&
      (await findPkg(V_LOW))?.isCurrent === false,
  );

  // ── 7b. 启动器自举清单契约（current=V_HIGH → 匿名 manifest 形态 + sidecar 下发 + 穿越拒绝）──
  const rowHighCur = await findPkg(V_HIGH);
  const man1 = await app.inject({ method: 'GET', url: '/updates/launcher/win-x64/manifest.json' });
  const man1Body = man1.json() as {
    desktopVersion?: string;
    revision?: number;
    launcherVersion?: string;
    launcher?: { sha512?: string; size?: number; url?: string };
  };
  check(
    '自举清单-形态契约（desktopVersion/revision 与 current 行一致 + launcherVersion=<桌面版本>-r<修订> + launcher.url 固定字面）',
    man1.statusCode === 200 &&
      String(man1.headers['content-type']).includes('application/json') &&
      man1Body.desktopVersion === V_HIGH &&
      man1Body.revision === rowHighCur?.revision &&
      man1Body.launcherVersion === `${V_HIGH}-r${rowHighCur?.revision}` &&
      man1Body.launcher?.url === '/updates/launcher/win-x64/launcher.exe',
  );
  const dlLauncher1 = await fetchStreamSha(`${SERVER_URL}/updates/launcher/win-x64/launcher.exe`);
  check(
    '自举更新-launcher.exe 匿名流式下发（200 + size/sha512(base64) 实算与清单声明一致）',
    dlLauncher1.err === '' &&
      dlLauncher1.status === 200 &&
      dlLauncher1.bytes === man1Body.launcher?.size &&
      dlLauncher1.sha === man1Body.launcher?.sha512,
  );
  if (dlLauncher1.err)
    console.error(
      `[verify] launcher.exe 下载异常：${dlLauncher1.err}（已读 ${dlLauncher1.bytes} 字节）`,
    );
  // 穿越拒绝：两端点均为固定字面路径（无 :file/:version 请求参数段），请求 URL 不参与任何路径拼装——
  // 穿越在结构上不可达；断言拒绝态（不绑死 404/400 码，与 feed 穿越断言同口径，不泄漏目录外文件）
  const ltrav1 = await app.inject({
    method: 'GET',
    url: '/updates/launcher/win-x64/..%2F..%2Fsecret',
  });
  const ltrav2 = await app.inject({ method: 'GET', url: '/updates/launcher/win-x64/%2e%2e' });
  check(
    '自举清单-路径穿越拒绝（固定字面路由，拒绝态不泄漏文件）',
    ltrav1.statusCode !== 200 && ltrav2.statusCode !== 200,
  );

  // ── 8. 官方检测收口：已一致 / 落后（current 指针 vs mock 官方最新版）──
  setMockFeed(V_HIGH, highExe); // mock 回到 current 版（此前停在 V_BAD，保证 in-sync 前置成立）
  const detSync = await app.inject({
    method: 'GET',
    url: '/api/admin/desktop-packages/official-latest',
    headers: auth,
  });
  check(
    '官方检测-已一致（current == 官方最新版 → in-sync）',
    detSync.statusCode === 200 &&
      detSync.json().comparison === 'in-sync' &&
      detSync.json().current?.version === V_HIGH,
  );
  setMockFeed(V_OLD, randomBytes(64 * 1024));
  const detBehind = await app.inject({
    method: 'GET',
    url: '/api/admin/desktop-packages/official-latest',
    headers: auth,
  });
  check(
    '官方检测-落后（current 超前于官方 → behind）',
    detBehind.statusCode === 200 && detBehind.json().comparison === 'behind',
  );

  // ── 9. feed 登记驱动（current = 官方纳入行：official-auto ymlData 渲染）──
  const yml1 = await app.inject({ method: 'GET', url: '/updates/feeds/win-x64/stable.yml' });
  check(
    'feed-stable.yml 登记驱动渲染（200 text/yaml + content-length=字节数 + 相对 url/sha512/size/channel）',
    yml1.statusCode === 200 &&
      String(yml1.headers['content-type']).includes('text/yaml') &&
      Number(yml1.headers['content-length']) === Buffer.byteLength(yml1.body, 'utf8') &&
      yml1.body.includes(`version: ${V_HIGH}\n`) &&
      yml1.body.includes(`  - url: deepseek-harness-${V_HIGH}-${PLATFORM}.exe\n`) &&
      yml1.body.includes(`    sha512: ${sha512b64(highExe)}\n`) &&
      yml1.body.includes(`    size: ${highExe.length}\n`) &&
      yml1.body.includes('channel: stable\n') &&
      !yml1.body.includes('http'),
  );
  const ymlNightly = await app.inject({ method: 'GET', url: '/updates/feeds/win-x64/nightly.yml' });
  check('feed-nightly.yml 404（企业仅 stable.yml）', ymlNightly.statusCode === 404);
  const exe1 = await app.inject({
    method: 'GET',
    url: `/updates/feeds/win-x64/deepseek-harness-${V_HIGH}-${PLATFORM}.exe`,
  });
  check(
    'feed-exe 流式 200（octet-stream + content-length + 内容与登记文件一致）',
    exe1.statusCode === 200 &&
      String(exe1.headers['content-type']).includes('application/octet-stream') &&
      Number(exe1.headers['content-length']) === highExe.length &&
      exe1.rawPayload.equals(highExe),
  );
  const feedAbsent = await app.inject({ method: 'GET', url: '/updates/feeds/win-x64/absent.yml' });
  const feedZip = await app.inject({
    method: 'GET',
    url: `/updates/feeds/win-x64/${enterpriseZipFileName(V_HIGH, 1)}`,
  });
  const feedOldExe = await app.inject({
    method: 'GET',
    url: `/updates/feeds/win-x64/deepseek-harness-${V_LOW}-${PLATFORM}.exe`,
  });
  check(
    'feed-非 current 文件名 404（absent.yml / 企业包 zip / 旧版本 exe 均不经 feed 通道）',
    feedAbsent.statusCode === 404 && feedZip.statusCode === 404 && feedOldExe.statusCode === 404,
  );
  const trav1 = await app.inject({ method: 'GET', url: '/updates/feeds/win-x64/%2e%2e' });
  const trav2 = await app.inject({ method: 'GET', url: '/updates/feeds/win-x64/..%2f..%2f.env' });
  // inject/light-my-request 会对 %2e%2e 做路径归一化（404 路由级）；不绑死拒绝码，
  // 本质断言 = 拒绝态 + JSON 错误体（无目录外内容泄露），与 desktop-routes.test 同口径
  check(
    'feed-穿越与非法文件名拒绝（非 200 且 JSON 错误体，不触文件系统）',
    trav1.statusCode !== 200 &&
      trav2.statusCode !== 200 &&
      String(trav1.headers['content-type']).includes('application/json') &&
      String(trav2.headers['content-type']).includes('application/json'),
  );

  // ── 9b. 分步升级场景 B 下载通道端到端（匿名真实 HTTP——stable.yml files[].url 相对定位 + exe sha512 声明校验）──
  let bYmlErr = '';
  let bYml = '';
  try {
    const r = await fetch(`${SERVER_URL}/updates/feeds/win-x64/stable.yml`);
    if (r.ok) bYml = await r.text();
    else bYmlErr = `HTTP ${r.status}`;
  } catch (err) {
    bYmlErr = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  }
  const bUrl = /^ {2}- url: (\S+)$/m.exec(bYml)?.[1]; // files[].url 相对文件名（客户端场景 B 定位方式）
  const bSha = /^ {4}sha512: (\S+)$/m.exec(bYml)?.[1]; // files 条目声明 sha512（4 空格缩进，顶层 sha512 不匹配）
  const bExe = bUrl ? await fetchStreamSha(`${SERVER_URL}/updates/feeds/win-x64/${bUrl}`) : null;
  check(
    '场景B-下载通道端到端（匿名 fetch yml → 相对定位 exe → sha512(base64) 与 stable.yml 声明一致）',
    bYmlErr === '' &&
      bUrl === `deepseek-harness-${V_HIGH}-${PLATFORM}.exe` &&
      bExe?.err === '' &&
      bExe?.status === 200 &&
      bExe?.sha === bSha &&
      bExe?.sha === sha512b64(highExe),
  );
  if (bYmlErr) console.error(`[verify] 场景B stable.yml 拉取异常：${bYmlErr}`);
  if (bExe?.err) console.error(`[verify] 场景B exe 下载异常：${bExe.err}`);

  // ── 10. permalink 双形态（匿名）──
  const cur1 = await app.inject({ method: 'GET', url: '/downloads/desktop/current' });
  check(
    'permalink-恒定链接 302 跟随 current',
    cur1.statusCode === 302 && cur1.headers.location === `/downloads/desktop/${V_HIGH}`,
  );
  // 按版本固定链接：真实 HTTP 流式下载（企业包数百 MB 量级语义）——全量读 + 实算 sha512。
  // 异常就地捕获记入结果（不让单点网络异常中断整场验收，finally 清理亦不掩盖原始错误）
  const rowHighPkg = await findPkg(V_HIGH);
  let dlMeta: { status: number; ct: string; cd: string | null; cl: number } | null = null;
  let dlBytes = 0;
  let dlSha = '';
  let dlErr = '';
  try {
    const dl = await fetch(`${SERVER_URL}/downloads/desktop/${V_HIGH}`);
    dlMeta = {
      status: dl.status,
      ct: String(dl.headers.get('content-type')),
      cd: dl.headers.get('content-disposition'),
      cl: Number(dl.headers.get('content-length')),
    };
    const dlHash = createHash('sha512');
    const reader = dl.body!.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      dlHash.update(value);
      dlBytes += value.length;
    }
    dlSha = dlHash.digest('base64');
  } catch (err) {
    dlErr = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  }
  check(
    'permalink-按版本 200 attachment（application/zip + 文件名 + content-length + 整包 sha512 流式实算一致）',
    dlErr === '' &&
      dlMeta?.status === 200 &&
      dlMeta?.ct.includes('application/zip') === true &&
      dlMeta?.cd === `attachment; filename="${enterpriseZipFileName(V_HIGH, 1)}"` &&
      dlMeta?.cl === rowHighPkg?.enterpriseSize &&
      dlBytes === rowHighPkg?.enterpriseSize &&
      dlSha === rowHighPkg?.enterpriseSha512,
  );
  if (dlErr) console.error(`[verify] permalink 按版本下载异常：${dlErr}（已读 ${dlBytes} 字节）`);
  // 旧 published 版本持续可下载（回退期分发保障）：只验头 + zip 魔数后中断流
  let oldOk = false;
  let oldErr = '';
  try {
    const dlOld = await fetch(`${SERVER_URL}/downloads/desktop/${V_LOW}`);
    const oldReader = dlOld.body!.getReader();
    const { value: oldHead } = await oldReader.read();
    await oldReader.cancel();
    oldOk =
      dlOld.status === 200 &&
      dlOld.headers
        .get('content-disposition')
        ?.includes(`attachment; filename="${enterpriseZipFileName(V_LOW, 1)}"`) === true &&
      oldHead != null &&
      oldHead[0] === 0x50 &&
      oldHead[1] === 0x4b;
  } catch (err) {
    oldErr = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  }
  check(
    'permalink-旧 published 版本持续可下载（PK zip 魔数 + attachment 头）',
    oldErr === '' && oldOk,
  );
  if (oldErr) console.error(`[verify] permalink 旧版本下载异常：${oldErr}`);
  const dlUnknown = await app.inject({ method: 'GET', url: '/downloads/desktop/9.8.7-verifydp' });
  const dlPending = await app.inject({ method: 'GET', url: `/downloads/desktop/${V_BAD}` });
  const dlInvalid = await app.inject({ method: 'GET', url: '/downloads/desktop/1.2' });
  const dlTrav = await app.inject({ method: 'GET', url: '/downloads/desktop/%2e%2e' });
  check(
    'permalink-无效版本 404（未登记/未发布）+ 非法版本段拒绝（路由 400 / 归一化 404）',
    dlUnknown.statusCode === 404 &&
      dlPending.statusCode === 404 &&
      dlInvalid.statusCode === 400 &&
      dlTrav.statusCode !== 200,
  );

  // ── 11. 回退：指针换指 + 知情提示 + 边界 ──
  const rb = await app.inject({
    method: 'POST',
    url: `/api/admin/desktop-packages/${V_LOW}/rollback`,
    headers: auth,
  });
  check(
    '回退-指针换指 + 知情提示（仅保护未升用户/已升不可降/向前修复）',
    rb.statusCode === 200 &&
      rb.json().isCurrent === true &&
      String(rb.json().notice).includes('无法降级') &&
      String(rb.json().notice).includes('向前修复') &&
      (await findPkg(V_LOW))?.isCurrent === true &&
      (await findPkg(V_HIGH))?.isCurrent === false,
  );
  const rbPending = await app.inject({
    method: 'POST',
    url: `/api/admin/desktop-packages/${V_BAD}/rollback`,
    headers: auth,
  });
  const rbUnknown = await app.inject({
    method: 'POST',
    url: '/api/admin/desktop-packages/9.8.7-verifydp/rollback',
    headers: auth,
  });
  check(
    '回退-边界（非 published 409 / 未登记 404）',
    rbPending.statusCode === 409 &&
      String(rbPending.json().error).includes('仅可回退至已发布版本') &&
      rbUnknown.statusCode === 404,
  );

  // ── 12. feed 收口：回退后 current 渲染切换（manual ymlData + exe 内容切换 + 恒定链接跟随）──
  const yml2 = await app.inject({ method: 'GET', url: '/updates/feeds/win-x64/stable.yml' });
  check(
    'feed-current 切换立即跟随（回退后 version/path/sha512/size/channel 切至旧版，无缓存半态）',
    yml2.statusCode === 200 &&
      yml2.body.includes(`version: ${V_LOW}\n`) &&
      yml2.body.includes(`  - url: ${lowExeName}\n`) &&
      yml2.body.includes(`    sha512: ${sha512b64(lowExe)}\n`) &&
      yml2.body.includes(`    size: ${lowExe.length}\n`) &&
      yml2.body.includes('channel: stable\n'),
  );
  const exe2 = await app.inject({ method: 'GET', url: `/updates/feeds/win-x64/${lowExeName}` });
  check(
    'feed-exe 随 current 切换（内容 = 回退版登记 exe）',
    exe2.statusCode === 200 && exe2.rawPayload.equals(lowExe),
  );
  const cur2 = await app.inject({ method: 'GET', url: '/downloads/desktop/current' });
  check(
    'permalink-恒定链接随回退跟随',
    cur2.statusCode === 302 && cur2.headers.location === `/downloads/desktop/${V_LOW}`,
  );

  // ── 12b. 启动器清单随 current 切换（回退后自举清单立即跟随旧版，无缓存半态）──
  const rowLowNow = await findPkg(V_LOW);
  const man2 = await app.inject({ method: 'GET', url: '/updates/launcher/win-x64/manifest.json' });
  const man2Body = man2.json() as {
    desktopVersion?: string;
    revision?: number;
    launcherVersion?: string;
    launcher?: { sha512?: string; size?: number };
  };
  check(
    '自举清单-随 current 回退切换（desktopVersion/revision/launcherVersion 立即跟随旧版，无缓存半态）',
    man2.statusCode === 200 &&
      man2Body.desktopVersion === V_LOW &&
      man2Body.revision === rowLowNow?.revision &&
      man2Body.launcherVersion === `${V_LOW}-r${rowLowNow?.revision}` &&
      man2Body.launcher?.sha512 != null &&
      man2Body.launcher?.sha512 !== man1Body.launcher?.sha512, // 启动器版本烙印不同 → sha 必随切换（非旧清单缓存）
  );
  const dlLauncher2 = await fetchStreamSha(`${SERVER_URL}/updates/launcher/win-x64/launcher.exe`);
  check(
    '自举更新-launcher.exe 随 current 切换（下载 sha512/size = 回退后清单声明）',
    dlLauncher2.err === '' &&
      dlLauncher2.status === 200 &&
      dlLauncher2.bytes === man2Body.launcher?.size &&
      dlLauncher2.sha === man2Body.launcher?.sha512,
  );
  if (dlLauncher2.err)
    console.error(
      `[verify] launcher.exe 回退后下载异常：${dlLauncher2.err}（已读 ${dlLauncher2.bytes} 字节）`,
    );

  // ── 12c. 自举清单无 current 终态（清空测试行自身指针 → 清单/下发双端点 404；确定性窗口，不依赖共享库形态）──
  await db
    .update(desktopPackages)
    .set({ isCurrent: false, updatedAt: new Date() })
    .where(and(eq(desktopPackages.version, V_LOW), eq(desktopPackages.platform, PLATFORM)));
  const man3 = await app.inject({ method: 'GET', url: '/updates/launcher/win-x64/manifest.json' });
  const lex3 = await app.inject({ method: 'GET', url: '/updates/launcher/win-x64/launcher.exe' });
  check(
    '自举清单-current 清空后双端点 404（manifest.json/launcher.exe 均无可自举更新内容）',
    man3.statusCode === 404 && lex3.statusCode === 404,
  );

  // ── 13. entitlement 增补契约 + revision 派生补全回归（发行物桌面版本增补 + 修订号派生纳入发行物指针变化）──
  const ent1 = await app.inject({ method: 'GET', url: '/api/entitlement', headers: auth });
  const ent1Body = ent1.json() as {
    revision?: number;
    artifact?: { artifactId?: string; desktopVersion?: string };
  };
  check(
    'entitlement-artifact.desktopVersion 增补（= 测试发行物适配桌面版本）+ revision 为正整数',
    ent1.statusCode === 200 &&
      ent1Body.artifact?.artifactId === ARTIFACT_ID &&
      ent1Body.artifact?.desktopVersion === ARTIFACT_DESKTOP &&
      Number.isInteger(ent1Body.revision) &&
      (ent1Body.revision ?? 0) > 0,
  );
  // revision 派生补全回归：登记晚于既有 createdAt 的新发行物（未来时间戳压制共享库一切真实时间戳，
  // 保证指针切换确定性）→ 发行物指针变化驱动 revision 严格变大（防"发行物更新而 preset 未变"漏检）
  await db.insert(artifacts).values({
    id: uuidv7(),
    artifactId: ARTIFACT_ID2,
    version: '1.0.0',
    manifestSha256: '0'.repeat(64),
    bundlePath: `artifacts/${ARTIFACT_ID2}/1.0.0.tar`,
    status: 'registered',
    createdAt: new Date(Date.now() + 3_600_000),
  });
  const ent2 = await app.inject({ method: 'GET', url: '/api/entitlement', headers: auth });
  const ent2Body = ent2.json() as { revision?: number; artifact?: { artifactId?: string } };
  check(
    'entitlement-revision 派生纳入发行物指针（新登记发行物 → 指针切换 + revision 严格变大）',
    ent2.statusCode === 200 &&
      ent2Body.artifact?.artifactId === ARTIFACT_ID2 &&
      (ent2Body.revision ?? 0) > (ent1Body.revision ?? 0),
  );
  await db.delete(artifacts).where(eq(artifacts.artifactId, ARTIFACT_ID2)); // 即时清理（finally 兜底）

  // ── 真机人工清单：GUI 主线无自动化通道（PS WinForms 哑渲染 + 真机安装/自替换，同 boot/对话人工验收口径）──
  results.push(
    'SKIP  真机人工清单：场景A 升/拒两路 / 场景B 两段确认全程 / 拒场景B 单线供给（已物化内容可用）/ 中途退出下次启动强制补齐闭环 / 启动器自举更新实演——人工清单验收',
  );
} finally {
  // 清理纪律：DB 行精确删（*-verifydp 版本 + ent-verify-dp 发行物行）→ 真机 current 指针还原 →
  // 临时 DATA_DIR 整删（本脚本独占）→ mock/server 进程关闭。env 注入保持指向已删临时路径
  // （不回收 DATA_DIR：杜绝迟到的后台任务回退到真机 data/ 写入）
  try {
    await db
      .delete(desktopPackages)
      .where(
        and(
          eq(desktopPackages.platform, PLATFORM),
          inArray(desktopPackages.version, TEST_VERSIONS),
        ),
      );
    await db.delete(artifacts).where(eq(artifacts.artifactId, ARTIFACT_ID));
    await db.delete(artifacts).where(eq(artifacts.artifactId, ARTIFACT_ID2)); // revision 派生回归行兜底（正常路径已即时清理）
    if (adaptRegVersion) {
      // 一键登记适配装配包场景行兜底（正常路径已即时清理；按响应 version 精确删行，不残留真机库）
      await db
        .delete(artifacts)
        .where(and(eq(artifacts.artifactId, ARTIFACT_ID), eq(artifacts.version, adaptRegVersion)));
    }
    for (const r of prevCurrent) {
      await db
        .update(desktopPackages)
        .set({ isCurrent: true, updatedAt: new Date() })
        .where(eq(desktopPackages.id, r.id));
    }
  } catch (err) {
    console.error(
      '注意：desktop-packages 测试数据清理失败，可执行 pnpm --filter @dsh-enterprise/server exec tsx scripts/cleanup-residue.ts 收尾。',
      err,
    );
  }
  setOfficialFeedBaseForTests(undefined);
  delete process.env.ENTERPRISE_SERVER_URL;
  // 先关 server（等待在途响应结束 → 释放 zip 文件句柄），再删临时目录（Windows 句柄未放会 ENOTEMPTY）
  mockServer.closeIdleConnections(); // undici keep-alive 连接即时回收，避免进程退出悬挂
  mockServer.close();
  try {
    await app.close(); // fastify close 仅接受回调——不可传 options（传对象会被当作 hook 回调炸掉）
  } catch (err) {
    console.error(
      `注意：测试 server 关闭异常（${err instanceof Error ? err.message : String(err)}）。`,
    );
  }
  // 临时 DATA_DIR 整删（本脚本独占）；失败仅告警不抛——杜绝掩盖主流程原始错误，残留位于 OS 临时区无害
  try {
    rmSync(dataRoot, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 });
  } catch (err) {
    console.error(
      `注意：临时 DATA_DIR 清理失败（${err instanceof Error ? err.message : String(err)}），路径：${dataRoot}`,
    );
  }
}

// 清理断言（仅在主流程无异常到达时执行；异常路径 cleanup 已由 finally 兜底）
const residue = await db
  .select({ version: desktopPackages.version })
  .from(desktopPackages)
  .where(
    and(eq(desktopPackages.platform, PLATFORM), inArray(desktopPackages.version, TEST_VERSIONS)),
  );
check(
  '测后清理-登记行清零（无 *-verifydp 残留，真机 feed 不被测试版本污染）',
  residue.length === 0,
);

const pass = results.filter((r) => r.startsWith('PASS')).length;
const fail = results.filter((r) => r.startsWith('FAIL')).length;
const skip = results.filter((r) => r.startsWith('SKIP')).length;
console.log(results.join('\n'));
console.log(`\nPASS ${pass} / FAIL ${fail} / SKIP ${skip}`);
console.log(process.exitCode ? '\n存在失败项' : '\n全部通过');
// 显式退出：清理已全部完成，undici keep-alive/pg 池句柄不再阻碍进程收尾（stdout 先冲刷防截断）
await new Promise<void>((resolve) => process.stdout.write('', () => resolve()));
process.exit(process.exitCode ?? 0);
