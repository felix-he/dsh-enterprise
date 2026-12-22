/**
 * @file 发行物登记与下载路由
 * @desc machine 上传（未签名构建产物）→ server 红线扫描 + 签名 + 存储 + 登记；
 *   用户下载 tar；治理端列表/撤回/组成透视/文件预览（admin）。
 * @author felix-he
 */
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { and, desc, eq } from 'drizzle-orm';
import { extractTar, scanRedline } from '@dsh-enterprise/shared';
import { db } from '../db/index.js';
import { artifacts } from '../db/schema.js';
import { requireUserOrCloudHost } from '../auth/cloud-host-guard.js';
import { requireAdmin, requireMachine, requireUser } from '../auth/guard.js';
import { bundleAbsPath, dataDir } from '../presets/bundle-store.js';
import {
  ArtifactPathError,
  buildPreview,
  deriveComposition,
  resolveArtifactFilePath,
} from './composition.js';
import { registerArtifactDir } from './register.js';

// 签名密钥与登记核心已拆至 register.ts；公钥经本模块再导出（presets/routes.js 既有导入路径不变）
export { signingPublicKey } from './register.js';

interface UploadMeta {
  artifactId?: string;
  version?: string;
  desktopVersion?: string | null;
}

// artifactId 与 version 形态约束（登记/透视端点共用同一规则）
const ARTIFACT_ID_RE = /^[0-9A-Za-z][0-9A-Za-z._-]{0,63}$/;
const VERSION_RE = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

/**
 * 已登记版本的存在性查询（不过滤 status：withdrawn 同样可透视——撤回后审计）
 * @param artifactId 发行物业务键
 * @param version 版本
 * @returns 行 id；不存在返回 null
 */
async function findRegisteredRow(
  artifactId: string,
  version: string,
): Promise<{ id: string } | null> {
  const rows = await db
    .select({ id: artifacts.id })
    .from(artifacts)
    .where(and(eq(artifacts.artifactId, artifactId), eq(artifacts.version, version)))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * 装配包适配桌面版本（build-manifest.json 版本锚；console 列表直列展示用）
 * @param artifactId 装配包业务键
 * @param version 版本
 * @returns 适配桌面版本；清单缺失/坏格式/未锁版本返回 null（与组成透视同容忍语义）
 */
function readArtifactDesktopVersion(artifactId: string, version: string): string | null {
  try {
    const bm = JSON.parse(
      readFileSync(
        join(dataDir(), 'artifacts', artifactId, version, 'build-manifest.json'),
        'utf8',
      ),
    ) as { desktopVersion?: unknown };
    return typeof bm.desktopVersion === 'string' ? bm.desktopVersion : null;
  } catch {
    return null;
  }
}

/**
 * 发行物域路由注册
 * @param app Fastify 实例
 */
export async function artifactRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/artifacts', { preHandler: requireMachine }, async (req, reply) => {
    const parts = req.parts();
    let meta: UploadMeta = {};
    let bundle: Buffer | null = null;
    for await (const part of parts) {
      if (part.type === 'file') {
        if (part.fieldname !== 'bundle')
          return reply.code(400).send({ error: 'unexpected file field' });
        bundle = Buffer.from(await part.toBuffer());
      } else if (part.fieldname === 'meta') {
        try {
          meta = JSON.parse(String(part.value)) as UploadMeta;
        } catch {
          return reply.code(400).send({ error: 'meta 必须为 JSON' });
        }
      }
    }
    const artifactId = meta.artifactId ?? '';
    const version = meta.version ?? '';
    if (!ARTIFACT_ID_RE.test(artifactId) || !VERSION_RE.test(version)) {
      return reply.code(400).send({ error: 'artifactId 与 version（semver）必填' });
    }
    if (!bundle) return reply.code(400).send({ error: 'bundle（tar）必填' });

    const tmpDir = await mkdtemp(join(tmpdir(), 'artifact-upload-'));
    try {
      // 1. 解包
      const tarPath = join(tmpDir, 'upload.tar');
      await writeFile(tarPath, bundle);
      await extractTar(tarPath, tmpDir);
      await rm(tarPath, { force: true });

      // 2. 红线扫描（违规则 422 拒绝并列出）
      const violations = scanRedline(tmpDir);
      if (violations.length > 0) {
        return reply.code(422).send({ error: '红线扫描未通过', violations });
      }

      // 3-6. 登记核心（对齐校验 → 签名 → 幂等三查 → 落盘 + 入库）见 register.ts，结果映射回原状态码与文案
      const outcome = await registerArtifactDir(tmpDir, { artifactId, version });
      if (outcome.kind === 'bad-manifest') {
        return reply.code(400).send({ error: '缺少 build-manifest.json（须由官方构建器产出）' });
      }
      if (outcome.kind === 'meta-mismatch') {
        return reply.code(400).send({ error: 'build-manifest 与上报 meta 不一致' });
      }
      if (outcome.kind === 'conflict') {
        return reply.code(409).send({ error: '该版本已登记且内容不同（manifestSha256 不一致）' });
      }
      if (outcome.kind === 'idempotent') {
        return { artifactId, version, manifestSha256: outcome.manifestSha256, idempotent: true };
      }
      return { artifactId, version, manifestSha256: outcome.manifestSha256 };
    } finally {
      await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  app.get(
    '/api/artifacts/:artifactId/:version/download',
    { preHandler: requireUserOrCloudHost },
    async (req, reply) => {
      const { artifactId, version } = req.params as { artifactId: string; version: string };
      const rows = await db
        .select()
        .from(artifacts)
        .where(and(eq(artifacts.artifactId, artifactId), eq(artifacts.version, version)))
        .limit(1);
      const row = rows[0];
      if (!row || row.status !== 'registered') {
        return reply.code(404).send({ error: '装配包不存在或已撤回' });
      }
      const tarBuffer = readFileSync(bundleAbsPath(row.bundlePath));
      return reply.type('application/x-tar').send(tarBuffer);
    },
  );

  // 最新版本指针（entitlement 与调试用）
  app.get('/api/artifacts/:artifactId/latest', { preHandler: requireUser }, async (req, reply) => {
    const { artifactId } = req.params as { artifactId: string };
    const rows = await db
      .select()
      .from(artifacts)
      .where(and(eq(artifacts.artifactId, artifactId), eq(artifacts.status, 'registered')))
      .orderBy(desc(artifacts.createdAt))
      .limit(1);
    const row = rows[0];
    if (!row) return reply.code(404).send({ error: '尚无已登记装配包' });
    return {
      artifactId: row.artifactId,
      version: row.version,
      manifestSha256: row.manifestSha256,
      downloadUrl: `/api/artifacts/${row.artifactId}/${row.version}/download`,
    };
  });

  // ── 发行物治理：撤回（registered→withdrawn；entitlement latest 指针随 registered 过滤自动剔除）──
  // 撤回 = 停新发：已登记客户端不受影响（发行物是 pin 指针，本地已物化不回收）
  app.post(
    '/api/artifacts/:artifactId/:version/withdraw',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const { artifactId, version } = req.params as { artifactId: string; version: string };
      const rows = await db
        .select({ id: artifacts.id, status: artifacts.status })
        .from(artifacts)
        .where(and(eq(artifacts.artifactId, artifactId), eq(artifacts.version, version)))
        .limit(1);
      const row = rows[0];
      if (!row) return reply.code(404).send({ error: '装配包不存在' });
      if (row.status === 'withdrawn') {
        return { artifactId, version, status: 'withdrawn', idempotent: true };
      }
      await db.update(artifacts).set({ status: 'withdrawn' }).where(eq(artifacts.id, row.id));
      return { artifactId, version, status: 'withdrawn' };
    },
  );

  // 发行物列表（console 治理页：登记历史 + 撤回状态展示）
  app.get('/api/artifacts', { preHandler: requireAdmin }, async () => {
    const rows = await db
      .select({
        artifactId: artifacts.artifactId,
        version: artifacts.version,
        manifestSha256: artifacts.manifestSha256,
        status: artifacts.status,
        createdAt: artifacts.createdAt,
      })
      .from(artifacts)
      .orderBy(desc(artifacts.createdAt));
    return {
      artifacts: rows.map((r) => ({
        ...r,
        desktopVersion: readArtifactDesktopVersion(r.artifactId, r.version),
        createdAt: r.createdAt.toISOString(),
      })),
    };
  });

  // ── 装配包透视（admin，含 withdrawn——撤回后审计）──
  // 组成推导仅依赖已存储产物：历史版本（本能力上线前登记的）无需重新登记即可透视
  app.get(
    '/api/artifacts/:artifactId/:version/composition',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const { artifactId, version } = req.params as { artifactId: string; version: string };
      if (!ARTIFACT_ID_RE.test(artifactId) || !VERSION_RE.test(version)) {
        return reply.code(400).send({ error: 'artifactId 与 version（semver）形态非法' });
      }
      if (!(await findRegisteredRow(artifactId, version))) {
        return reply.code(404).send({ error: '装配包不存在' });
      }
      const storeDir = join(dataDir(), 'artifacts', artifactId, version);
      if (!existsSync(storeDir)) return reply.code(404).send({ error: '装配包存储目录缺失' });
      return deriveComposition(storeDir);
    },
  );

  // 文件预览：请求路径经归一化必须落在该装配包存储目录内（穿越与编码变体统一拒绝）；
  // 超 256 KiB 或非文本白名单 → 仅返回元信息（path/size/sha256），内容字段不返回
  app.get(
    '/api/artifacts/:artifactId/:version/preview',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const { artifactId, version } = req.params as { artifactId: string; version: string };
      if (!ARTIFACT_ID_RE.test(artifactId) || !VERSION_RE.test(version)) {
        return reply.code(400).send({ error: 'artifactId 与 version（semver）形态非法' });
      }
      if (!(await findRegisteredRow(artifactId, version))) {
        return reply.code(404).send({ error: '装配包不存在' });
      }
      const rawPath = (req.query as { path?: unknown }).path;
      if (typeof rawPath !== 'string') {
        return reply.code(400).send({ error: 'path 参数必填' });
      }
      // 路径安全先于存在性判定：非法路径不泄露目录外信息
      const storeDir = join(dataDir(), 'artifacts', artifactId, version);
      let abs: string;
      try {
        abs = resolveArtifactFilePath(storeDir, rawPath);
      } catch (err) {
        if (err instanceof ArtifactPathError) return reply.code(400).send({ error: '非法路径' });
        throw err;
      }
      const buf = await readFile(abs).catch((err: NodeJS.ErrnoException) => {
        if (err.code === 'ENOENT') return null;
        throw err;
      });
      if (buf === null) return reply.code(404).send({ error: '文件不存在' });
      return buildPreview(rawPath, buf);
    },
  );
}
