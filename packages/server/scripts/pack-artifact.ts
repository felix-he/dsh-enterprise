/**
 * @file 在开发机打出装配包 tar
 * @desc pnpm plugins:pack -- --desktop-version <当前已发布桌面版本>。
 *   先构建客户端包，再按已登录会话查询下一版本号，红线命中则不产出 tar。不上传、不登记、不含签名。
 * @author felix-he
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildArtifact,
  packTar,
  resolveTrimPlaceholders,
  scanRedline,
  type TrimProfile,
} from '@dsh-enterprise/shared';
import { runClientBuilds } from '../src/plugins/client-build.js';
import {
  PACK_ARTIFACT_ID,
  readDesktopVersionArg,
  versionFromLatestResponse,
} from '../src/artifacts/pack-version.js';

interface ShellConfig {
  serverUrl?: string;
}

interface ShellSession {
  token?: string;
  expiresAt?: string;
}

/**
 * 壳目录：与 client-shell 的 SHELL_DIR 同一规则
 * @returns ~/.dsh-enterprise，或 DSH_ENT_DIR
 */
function shellDir(): string {
  return process.env.DSH_ENT_DIR ?? join(homedir(), '.dsh-enterprise');
}

/**
 * 读取已有壳配置与未过期会话。缺失时抛出，不生成配置模板
 * @returns 治理服务地址与会话 token
 */
function loadLoggedInShell(): { serverUrl: string; token: string } {
  const dir = shellDir();
  const configPath = join(dir, 'config.json');
  if (!existsSync(configPath)) {
    throw new Error(`未找到壳配置（${configPath}），请先执行 dsh-ent login。`);
  }
  const config = JSON.parse(readFileSync(configPath, 'utf8')) as ShellConfig;
  if (!config.serverUrl) throw new Error(`壳配置缺少 serverUrl（${configPath}）。`);
  const sessionPath = join(dir, 'session.json');
  if (!existsSync(sessionPath)) throw new Error('未登录或登录已过期，请先执行 dsh-ent login。');
  const session = JSON.parse(readFileSync(sessionPath, 'utf8')) as ShellSession;
  const expiresAt = session.expiresAt ? Date.parse(session.expiresAt) : Number.NaN;
  if (!session.token || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
    throw new Error('未登录或登录已过期，请先执行 dsh-ent login。');
  }
  return { serverUrl: config.serverUrl.replace(/\/+$/, ''), token: session.token };
}

const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));
const pluginsDir = join(repoRoot, 'packages', 'enterprise-plugins');

let desktopVersion: string;
try {
  desktopVersion = readDesktopVersionArg(process.argv.slice(2));
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}

const built = runClientBuilds(pluginsDir);
if (!built.ok) {
  console.error(`客户端构建失败：${built.name}`);
  process.exit(built.status);
}

let serverUrl: string;
let token: string;
try {
  ({ serverUrl, token } = loadLoggedInShell());
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}

let version: string;
try {
  const res = await fetch(`${serverUrl}/api/artifacts/${PACK_ARTIFACT_ID}/latest`, {
    headers: { authorization: `Bearer ${token}` },
  });
  const body = (await res.json().catch(() => null)) as { version?: string } | null;
  version = versionFromLatestResponse(res.status, body?.version ?? null);
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}

const rawTrim = JSON.parse(
  readFileSync(join(repoRoot, 'packages', 'server', 'config', 'trim-profile.json'), 'utf8'),
) as TrimProfile;
const trim = resolveTrimPlaceholders(rawTrim, { SERVER_URL: serverUrl });
const outDir = mkdtempSync(join(tmpdir(), 'ent-pack-'));
try {
  buildArtifact(
    outDir,
    trim,
    { artifactId: PACK_ARTIFACT_ID, version, desktopVersion },
    { pluginsDir },
  );
  const violations = scanRedline(outDir);
  if (violations.length > 0) {
    console.error(`红线扫描命中 ${violations.length} 项，不产出装配包：`);
    for (const violation of violations) console.error(`  [${violation.rule}] ${violation.path}`);
    process.exit(1);
  }
  const tarDir = join(repoRoot, 'dist', 'artifacts');
  mkdirSync(tarDir, { recursive: true });
  const tarPath = join(tarDir, `${PACK_ARTIFACT_ID}-${version}.tar`);
  await packTar(outDir, tarPath);
  console.log(tarPath);
} finally {
  rmSync(outDir, { recursive: true, force: true });
}
