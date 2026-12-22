/**
 * @file 管理员上传登记装配包
 * @desc 解包后只读 build-manifest.json。锚与当前已发布桌面不一致、为空，或当前没有已发布桌面时拒绝，
 *   不改写清单。通过后再走与机器通道相同的红线扫描和登记核心。预览不签名、不落盘。
 *   硬删仅对已撤回版本：DELETE 清 DB 行与落盘，已登记 409 须先撤回。
 * @author felix-he
 */
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { and, eq } from 'drizzle-orm';
import { extractTar, scanRedline, type RedlineViolation } from '@dsh-enterprise/shared';
import { requireAdmin } from '../auth/guard.js';
import { db } from '../db/index.js';
import { artifacts, desktopPackages } from '../db/schema.js';
import { PLATFORM } from '../desktop-packages/decisions.js';
import { currentDesktopPackage } from '../updates/routes.js';
import { resolveArtifactGenerateAnchor } from './generate-anchor.js';
import { generateAndRegisterArtifact, mapGenerateArtifactToHttp } from './generate-artifact.js';
import { planDeleteArtifact } from './delete-decision.js';
import { purgeArtifactOnDisk } from './purge-artifact.js';
import { registerArtifactDir } from './register.js';
import { decideUploadedManifest, type UploadedManifest } from './upload-decision.js';

const ARTIFACT_ID_RE = /^[0-9A-Za-z][0-9A-Za-z._-]{0,63}$/;
const VERSION_RE = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

/** 预览或登记的结果。失败时 status 为响应码 */
export type AdminArtifactResult =
  | {
      ok: true;
      artifactId: string;
      version: string;
      desktopVersion: string;
      manifestSha256?: string;
      idempotent?: boolean;
    }
  | { ok: false; status: 400 | 409 | 422; error: string; violations?: RedlineViolation[] };

/**
 * 读取 multipart 字段 bundle。字段不对或缺失时已写回响应
 * @param req 请求
 * @param reply 响应
 * @returns tar 字节；已写回错误时为 undefined
 */
async function readBundle(req: FastifyRequest, reply: FastifyReply): Promise<Buffer | undefined> {
  const parts = req.parts();
  let bundle: Buffer | null = null;
  for await (const part of parts) {
    if (part.type !== 'file') continue;
    if (part.fieldname !== 'bundle') {
      await reply.code(400).send({ error: 'unexpected file field' });
      return undefined;
    }
    bundle = Buffer.from(await part.toBuffer());
  }
  if (!bundle) {
    await reply.code(400).send({ error: 'bundle（tar）必填' });
    return undefined;
  }
  return bundle;
}

/**
 * 把上传的 tar 解到临时目录
 * @param bundle tar 字节
 * @returns 解包目录（调用方负责删除；登记成功时目录已被移走）
 */
async function stageBundle(bundle: Buffer): Promise<string> {
  const tmpDir = await mkdtemp(join(tmpdir(), 'artifact-admin-'));
  const tarPath = join(tmpDir, 'upload.tar');
  await writeFile(tarPath, bundle);
  await extractTar(tarPath, tmpDir);
  await rm(tarPath, { force: true });
  return tmpDir;
}

/**
 * 读取清单。缺失或坏 JSON 视为没有清单
 * @param dir 解包目录
 * @returns 清单对象；不可读时为 null
 */
function readManifest(dir: string): UploadedManifest | null {
  try {
    return JSON.parse(readFileSync(join(dir, 'build-manifest.json'), 'utf8')) as UploadedManifest;
  } catch {
    return null;
  }
}

/**
 * 预览：清单判定 + 红线扫描，不登记
 * @param dir 解包目录
 * @returns 可登记时的标识、版本和桌面版本锚；否则为拒绝
 */
export async function previewArtifactDir(dir: string): Promise<AdminArtifactResult> {
  const current = await currentDesktopPackage();
  const decision = decideUploadedManifest(readManifest(dir), current?.version ?? null);
  if (!decision.ok) return decision;
  const violations = scanRedline(dir);
  if (violations.length > 0) {
    return { ok: false, status: 422, error: '红线扫描未通过', violations };
  }
  return {
    ok: true,
    artifactId: decision.artifactId,
    version: decision.version,
    desktopVersion: decision.desktopVersion,
  };
}

/**
 * 登记：与预览相同的拒绝条件，通过后签名并落盘
 * @param dir 解包目录（登记成功后已被移入存储目录）
 * @returns 登记结果；同版本同内容为幂等放行
 */
export async function commitArtifactDir(dir: string): Promise<AdminArtifactResult> {
  const preview = await previewArtifactDir(dir);
  if (!preview.ok) return preview;
  const outcome = await registerArtifactDir(dir, {
    artifactId: preview.artifactId,
    version: preview.version,
  });
  if (outcome.kind === 'bad-manifest') {
    return { ok: false, status: 400, error: '缺少 build-manifest.json（须由官方构建器产出）' };
  }
  if (outcome.kind === 'meta-mismatch') {
    return { ok: false, status: 400, error: 'build-manifest 与上报 meta 不一致' };
  }
  if (outcome.kind === 'conflict') {
    return { ok: false, status: 409, error: '该版本已登记且内容不同（manifestSha256 不一致）' };
  }
  return {
    ok: true,
    artifactId: preview.artifactId,
    version: preview.version,
    desktopVersion: preview.desktopVersion,
    manifestSha256: outcome.manifestSha256,
    ...(outcome.kind === 'idempotent' ? { idempotent: true } : {}),
  };
}

/**
 * 把判定结果写回响应
 * @param reply 响应
 * @param result 预览或登记结果
 * @returns 已发送的响应体
 */
function sendResult(reply: FastifyReply, result: AdminArtifactResult) {
  if (!result.ok) {
    return reply.code(result.status).send({
      error: result.error,
      ...(result.violations ? { violations: result.violations } : {}),
    });
  }
  return {
    artifactId: result.artifactId,
    version: result.version,
    desktopVersion: result.desktopVersion,
    ...(result.manifestSha256 ? { manifestSha256: result.manifestSha256 } : {}),
    ...(result.idempotent ? { idempotent: true } : {}),
  };
}

/**
 * 管理员上传装配包：预览与登记
 * @param app Fastify 实例
 */
export async function adminArtifactRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    '/api/admin/artifacts/generate-preview',
    { preHandler: requireAdmin },
    async (_req, reply) => {
      const rows = await db
        .select({
          version: desktopPackages.version,
          enterprisePath: desktopPackages.enterprisePath,
          isCurrent: desktopPackages.isCurrent,
        })
        .from(desktopPackages)
        .where(eq(desktopPackages.platform, PLATFORM));
      const anchor = resolveArtifactGenerateAnchor(rows);
      if (!anchor.ok) {
        return reply.code(409).send({ error: anchor.error });
      }
      return {
        desktopVersion: anchor.desktopVersion,
        anchorSource: anchor.anchorSource,
      };
    },
  );

  app.post('/api/admin/artifacts/generate', { preHandler: requireAdmin }, async (_req, reply) => {
    const rows = await db
      .select({
        version: desktopPackages.version,
        enterprisePath: desktopPackages.enterprisePath,
        isCurrent: desktopPackages.isCurrent,
      })
      .from(desktopPackages)
      .where(eq(desktopPackages.platform, PLATFORM));
    const anchor = resolveArtifactGenerateAnchor(rows);
    if (!anchor.ok) {
      return reply.code(409).send({ error: anchor.error });
    }
    const result = await generateAndRegisterArtifact(anchor.desktopVersion);
    const mapped = mapGenerateArtifactToHttp(result);
    return reply.code(mapped.status).send(mapped.body);
  });

  app.post('/api/admin/artifacts/preview', { preHandler: requireAdmin }, async (req, reply) => {
    const bundle = await readBundle(req, reply);
    if (!bundle) return;
    const dir = await stageBundle(bundle);
    try {
      return sendResult(reply, await previewArtifactDir(dir));
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  app.post('/api/admin/artifacts', { preHandler: requireAdmin }, async (req, reply) => {
    const bundle = await readBundle(req, reply);
    if (!bundle) return;
    const dir = await stageBundle(bundle);
    try {
      return sendResult(reply, await commitArtifactDir(dir));
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  // ── 手动清理：仅已撤回版本可删（DB + 落盘）；已登记 409 须先撤回；落盘失败不回滚 DB ──
  app.delete<{ Params: { artifactId: string; version: string } }>(
    '/api/admin/artifacts/:artifactId/:version',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const { artifactId, version } = req.params;
      if (!ARTIFACT_ID_RE.test(artifactId) || !VERSION_RE.test(version)) {
        return reply.code(400).send({ error: 'artifactId 与 version（semver）形态非法' });
      }
      const rows = await db
        .select({ status: artifacts.status, bundlePath: artifacts.bundlePath })
        .from(artifacts)
        .where(and(eq(artifacts.artifactId, artifactId), eq(artifacts.version, version)))
        .limit(1);
      const row = rows[0];
      const plan = planDeleteArtifact({
        exists: !!row,
        status: (row?.status ?? 'registered') as 'registered' | 'withdrawn',
      });
      if (plan.kind === 'not-found') return reply.code(404).send({ error: '装配包不存在' });
      if (plan.kind === 'must-withdraw') {
        return reply.code(409).send({ error: '须先撤回该版本，再删除登记记录与落盘文件' });
      }
      if (!row) return reply.code(404).send({ error: '装配包不存在' });
      const bundlePath = row.bundlePath;
      await db
        .delete(artifacts)
        .where(and(eq(artifacts.artifactId, artifactId), eq(artifacts.version, version)));
      const { warning } = await purgeArtifactOnDisk(bundlePath);
      return { artifactId, version, deleted: true, ...(warning ? { warning } : {}) };
    },
  );
}
