/**
 * @file 治理端编译并登记装配包
 * @desc 与 pnpm plugins:build 相同地执行带 scripts/build.mjs 的插件，再纯净构建 enterprise/、
 *   与最新已登记装配包比对 enterprise 树与 desktopVersion（不含 trim-profile 烙包值）；无变化则幂等返回已有版本。
 *   红线扫描与 registerArtifactDir 登记；整段持内存锁，并行请求 409。
 * @author TraeCode
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { and, desc, eq } from 'drizzle-orm';
import {
  buildArtifact,
  resolveTrimPlaceholders,
  scanRedline,
  type TrimProfile,
  type RedlineViolation,
} from '@dsh-enterprise/shared';
import { db } from '../db/index.js';
import { artifacts } from '../db/schema.js';
import { nextArtifactVersion } from '../desktop-packages/decisions.js';
import { resolveBrandingServerUrl } from '../desktop-packages/package.js';
import { runClientBuilds } from '../plugins/client-build.js';
import { dataDir } from '../presets/bundle-store.js';
import { registerArtifactDir } from './register.js';
import { PACK_ARTIFACT_ID } from './pack-version.js';

/** 生成进行中（勿复用 PackagingInProgressError 文案） */
export class ArtifactGenerateInProgressError extends Error {
  constructor() {
    super('装配包正在生成中，请稍候再试');
  }
}

let generateInFlight = false;

export type GenerateArtifactSuccess = {
  artifactId: string;
  version: string;
  desktopVersion: string;
  manifestSha256: string;
  idempotent?: boolean;
};

export type GenerateArtifactFailure =
  | { kind: 'in-progress' }
  | { kind: 'client-build-failed'; name: string }
  | { kind: 'plugins-unavailable'; pluginsDir: string }
  | { kind: 'trim-unreadable'; trimPath: string; detail: string }
  | { kind: 'branding-invalid'; message: string }
  | { kind: 'redline'; violations: RedlineViolation[] }
  | { kind: 'bad-manifest' }
  | { kind: 'meta-mismatch' }
  | { kind: 'conflict' };

export type GenerateArtifactResult =
  { ok: true; value: GenerateArtifactSuccess } | { ok: false; error: GenerateArtifactFailure };

function defaultPluginsDir(): string {
  return fileURLToPath(new URL('../../../enterprise-plugins', import.meta.url));
}

export type GenerateArtifactOptions = {
  artifactId?: string;
  pluginsDir?: string;
};

let generateArtifactTestOptions: GenerateArtifactOptions | undefined;

/** verify 脚本与单测隔离发行物/插件目录；生产不调用 */
export function setGenerateArtifactOptionsForTests(
  options: GenerateArtifactOptions | undefined,
): void {
  generateArtifactTestOptions = options;
}

function defaultTrimPath(): string {
  return fileURLToPath(new URL('../../config/trim-profile.json', import.meta.url));
}

/**
 * 对装配产物下的 enterprise/ 目录做确定性内容散列（路径字典序 + 文件字节）
 * @param artifactRoot 装配包根目录（含 enterprise/）
 */
export function hashEnterpriseTree(artifactRoot: string): string | null {
  try {
    const base = join(artifactRoot, 'enterprise');
    if (!existsSync(base)) return null;
    const files: string[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir).sort()) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else files.push(relative(base, p).split(sep).join('/'));
      }
    };
    walk(base);
    files.sort();
    const h = createHash('sha256');
    for (const rel of files) {
      h.update(rel);
      h.update('\0');
      h.update(readFileSync(join(base, rel)));
      h.update('\0');
    }
    return h.digest('hex');
  } catch {
    return null;
  }
}

function readDesktopVersionFromManifest(dir: string): string | null {
  try {
    const raw = JSON.parse(readFileSync(join(dir, 'build-manifest.json'), 'utf8')) as {
      desktopVersion?: string | null;
    };
    return typeof raw.desktopVersion === 'string' && raw.desktopVersion ? raw.desktopVersion : null;
  } catch {
    return null;
  }
}

type LatestFingerprint = {
  artifactId: string;
  version: string;
  manifestSha256: string;
  enterpriseSha256: string;
  desktopVersion: string | null;
};

async function readLatestRegisteredVersion(artifactId: string): Promise<string | null> {
  const latestRows = await db
    .select({ version: artifacts.version })
    .from(artifacts)
    .where(and(eq(artifacts.artifactId, artifactId), eq(artifacts.status, 'registered')))
    .orderBy(desc(artifacts.createdAt))
    .limit(1);
  return latestRows[0]?.version ?? null;
}

async function readLatestRegisteredFingerprint(
  artifactId: string,
): Promise<LatestFingerprint | null> {
  const latestRows = await db
    .select({
      version: artifacts.version,
      manifestSha256: artifacts.manifestSha256,
    })
    .from(artifacts)
    .where(and(eq(artifacts.artifactId, artifactId), eq(artifacts.status, 'registered')))
    .orderBy(desc(artifacts.createdAt))
    .limit(1);
  const row = latestRows[0];
  if (!row) return null;
  const storeDir = join(dataDir(), 'artifacts', artifactId, row.version);
  try {
    const entHash = hashEnterpriseTree(storeDir);
    if (entHash === null) return null;
    const desktopVersion = readDesktopVersionFromManifest(storeDir);
    return {
      artifactId,
      version: row.version,
      manifestSha256: row.manifestSha256,
      enterpriseSha256: entHash,
      desktopVersion,
    };
  } catch {
    return null;
  }
}

function sameArtifactContent(
  stagedDir: string,
  desktopVersion: string,
  prior: LatestFingerprint,
): boolean {
  const entHash = hashEnterpriseTree(stagedDir);
  if (entHash === null) return false;
  if (entHash !== prior.enterpriseSha256) return false;
  const stagedDesktop = readDesktopVersionFromManifest(stagedDir);
  return stagedDesktop === desktopVersion && prior.desktopVersion === desktopVersion;
}

/**
 * 按指定桌面版本锚编译、装配并登记装配包（含内容幂等与版本自增）
 * @param desktopVersion 写入 build-manifest.desktopVersion 的桌面版本
 */
export async function generateAndRegisterArtifact(
  desktopVersion: string,
  options?: GenerateArtifactOptions,
): Promise<GenerateArtifactResult> {
  if (generateInFlight) {
    return { ok: false, error: { kind: 'in-progress' } };
  }
  generateInFlight = true;
  try {
    const mergedOptions = { ...generateArtifactTestOptions, ...options };
    const artifactId = mergedOptions.artifactId ?? PACK_ARTIFACT_ID;
    const pluginsDir = mergedOptions.pluginsDir ?? defaultPluginsDir();
    if (!existsSync(join(pluginsDir, 'ui-brand', 'package.json'))) {
      return {
        ok: false,
        error: { kind: 'plugins-unavailable', pluginsDir },
      };
    }

    const buildResult = runClientBuilds(pluginsDir);
    if (!buildResult.ok) {
      return { ok: false, error: { kind: 'client-build-failed', name: buildResult.name } };
    }

    const trimPath = defaultTrimPath();
    let rawTrim: TrimProfile;
    try {
      rawTrim = JSON.parse(readFileSync(trimPath, 'utf8')) as TrimProfile;
    } catch (err) {
      return {
        ok: false,
        error: {
          kind: 'trim-unreadable',
          trimPath,
          detail: err instanceof Error ? err.message : String(err),
        },
      };
    }

    let brandingUrl: string;
    try {
      brandingUrl = resolveBrandingServerUrl();
    } catch (err) {
      return {
        ok: false,
        error: {
          kind: 'branding-invalid',
          message: err instanceof Error ? err.message : String(err),
        },
      };
    }

    const priorFingerprint = await readLatestRegisteredFingerprint(artifactId);
    const latestVersion = await readLatestRegisteredVersion(artifactId);
    const draftVersion = nextArtifactVersion(latestVersion);
    const tmpDir = await mkdtemp(join(tmpdir(), 'ent-generate-'));
    try {
      const trim = resolveTrimPlaceholders(rawTrim, { SERVER_URL: brandingUrl });
      buildArtifact(
        tmpDir,
        trim,
        { artifactId, version: draftVersion, desktopVersion },
        { pluginsDir },
      );

      if (priorFingerprint && sameArtifactContent(tmpDir, desktopVersion, priorFingerprint)) {
        return {
          ok: true,
          value: {
            artifactId,
            version: priorFingerprint.version,
            desktopVersion,
            manifestSha256: priorFingerprint.manifestSha256,
            idempotent: true,
          },
        };
      }

      const violations = scanRedline(tmpDir);
      if (violations.length > 0) {
        return { ok: false, error: { kind: 'redline', violations } };
      }

      const outcome = await registerArtifactDir(tmpDir, { artifactId, version: draftVersion });
      if (outcome.kind === 'registered' || outcome.kind === 'idempotent') {
        return {
          ok: true,
          value: {
            artifactId,
            version: draftVersion,
            desktopVersion,
            manifestSha256: outcome.manifestSha256,
            ...(outcome.kind === 'idempotent' ? { idempotent: true } : {}),
          },
        };
      }
      if (outcome.kind === 'conflict') {
        return { ok: false, error: { kind: 'conflict' } };
      }
      if (outcome.kind === 'bad-manifest') {
        return { ok: false, error: { kind: 'bad-manifest' } };
      }
      return { ok: false, error: { kind: 'meta-mismatch' } };
    } finally {
      await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
    }
  } finally {
    generateInFlight = false;
  }
}

/**
 * 将生成结果映射为 HTTP 状态与 JSON 体字段（路由层复用）
 */
export function mapGenerateArtifactToHttp(result: GenerateArtifactResult): {
  status: number;
  body: Record<string, unknown>;
} {
  if (result.ok) {
    return {
      status: 200,
      body: {
        artifactId: result.value.artifactId,
        version: result.value.version,
        desktopVersion: result.value.desktopVersion,
        manifestSha256: result.value.manifestSha256,
        ...(result.value.idempotent ? { idempotent: true } : {}),
      },
    };
  }
  const e = result.error;
  switch (e.kind) {
    case 'in-progress':
      return { status: 409, body: { error: new ArtifactGenerateInProgressError().message } };
    case 'client-build-failed':
      return { status: 422, body: { error: `客户端构建失败：${e.name}` } };
    case 'plugins-unavailable':
      return {
        status: 503,
        body: {
          error: `装配包构建输入缺失：企业插件集不可达（${e.pluginsDir}），请检查部署形态`,
        },
      };
    case 'trim-unreadable':
      return {
        status: 500,
        body: {
          error: `装配包构建输入缺失：裁剪配置不可读（${e.trimPath}）`,
          detail: e.detail,
        },
      };
    case 'branding-invalid':
      return { status: 400, body: { error: e.message } };
    case 'redline':
      return { status: 422, body: { error: '红线扫描未通过', violations: e.violations } };
    case 'conflict':
      return { status: 409, body: { error: '该版本已登记且内容不同（manifestSha256 不一致）' } };
    case 'bad-manifest':
      return { status: 400, body: { error: '缺少 build-manifest.json（须由官方构建器产出）' } };
    case 'meta-mismatch':
      return { status: 400, body: { error: 'build-manifest 与上报 meta 不一致' } };
    default:
      return { status: 500, body: { error: '未知错误' } };
  }
}
