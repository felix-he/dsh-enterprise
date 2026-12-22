/**
 * @file 插件市场路由
 * @desc 插件市场路由：登记（提交）/ 目录 / 详情 / 匿名下载 四域。
 *   凭据模式：POST /api/extensions/submit-credentials 开放铸造 extension:submit 短期凭据——
 *   无门禁（全员可提交，与 preset 铸造端点的 admin/白名单门禁 + 403 no_submit_grant 对照差异），
 *   提交实名归因落 submittedBy（不设 FK：归属记录不随账号删除）。
 *   登记核心（幂等判定 / 落盘 / 事务）见 register.ts：插件 = (type, name, version) 三查
 *   （无行登记 draft / 同 sha 放行 / 异 sha 409）；技能 = 自增序号（最新序号同 sha 幂等放行，否则
 *   max+1 提交即 published）。
 *   tar 落盘为不透明字节流（本域只做字节存取与 sha256 指纹）；红线扫描与兼容性检查已由
 *   review.ts 在 publish 时点执行（治理流见 govern.ts），admin 审核信息面走单版本 review 端点。
 * @author felix-he
 */
import { createHash } from 'node:crypto';
import { createReadStream, statSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { and, desc, eq } from 'drizzle-orm';
import { MAX_EXTENSION_BYTES, validateEgressHostLiterals } from '@dsh-enterprise/shared';
import { db } from '../db/index.js';
import { accounts, extensions, extensionVersions } from '../db/schema.js';
import { requireExtensionSubmitter, requireUser } from '../auth/guard.js';
import { mintExtensionSubmitCredential } from '../auth/submit-credentials.js';
import { resolveSession } from '../auth/session.js';
import { extensionBundleAbsPath } from './store.js';
import {
  attemptRegister,
  refreshExtensionMeta,
  type RegisterOutcome,
  type SubmitPayload,
} from './register.js';
import { extensionGovernRoutes } from './govern.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// 宽松 semver（与 preset VERSION_RE 同规则——插件提交/下载两端口径一致）
const VERSION_RE = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
// npm 包名（scoped 可选；name 上限 214 为 npm 官方上限，长度单独判定）
const NPM_PACKAGE_NAME_RE = /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;
// 技能目录名：kebab-case
const SKILL_NAME_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
// 下载口版本段白名单：插件 semver 或技能自增序号（纯数字）——先于一切查找，拒绝穿越/编码变体
const DOWNLOAD_VERSION_RE = /^(?:\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?|\d+)$/;

/**
 * 插件市场路由注册
 * @param app Fastify 实例
 */
export async function extensionRoutes(app: FastifyInstance): Promise<void> {
  // ── 提交凭据铸造（全员可提交）──
  // 与 preset 铸造端点对照：那边有资格判定（admin 或白名单，无资格 403 no_submit_grant）；
  // 本端点无门禁——插件市场基线「全员可提交」，任何有效会话账号可铸造 extension:submit。
  // 明文 token 仅此一次返回，不落日志/审计（凭据纪律）。
  app.post('/api/extensions/submit-credentials', { preHandler: requireUser }, async (req) => {
    const minted = await mintExtensionSubmitCredential(req.account!.id);
    return { token: minted.token, expiresAt: minted.expiresAt.toISOString() };
  });

  // ── 提交登记（multipart）──
  app.post(
    '/api/extensions/submit',
    { preHandler: requireExtensionSubmitter },
    async (req, reply) => {
      // multipart 解析（对齐 preset 提交端点：未知 file 字段 400，未知 value 字段忽略——前向兼容）
      const parts = req.parts();
      let type = '';
      let name = '';
      let version: string | undefined;
      let displayName: string | undefined;
      let description: string | undefined;
      let origin = '';
      let upstreamRepo: string | undefined;
      let upstreamVersion: string | undefined;
      let license: string | undefined;
      let siblingPackagesRaw: string | undefined;
      let egressHostsRaw: string | undefined;
      let bundle: Buffer | null = null;
      for await (const part of parts) {
        if (part.type === 'file') {
          if (part.fieldname !== 'bundle')
            return reply.code(400).send({ error: 'unexpected file field' });
          bundle = Buffer.from(await part.toBuffer());
        } else {
          if (part.fieldname === 'type') type = String(part.value);
          else if (part.fieldname === 'name') name = String(part.value);
          else if (part.fieldname === 'version') version = String(part.value);
          else if (part.fieldname === 'displayName') displayName = String(part.value);
          else if (part.fieldname === 'description') description = String(part.value);
          else if (part.fieldname === 'origin') origin = String(part.value);
          else if (part.fieldname === 'upstreamRepo') upstreamRepo = String(part.value);
          else if (part.fieldname === 'upstreamVersion') upstreamVersion = String(part.value);
          else if (part.fieldname === 'license') license = String(part.value);
          else if (part.fieldname === 'siblingPackages') siblingPackagesRaw = String(part.value);
          else if (part.fieldname === 'egressHosts') egressHostsRaw = String(part.value);
        }
      }

      // ── 契约校验（形态先于语义，逐字段短路）──
      if (!bundle) return reply.code(400).send({ error: 'bundle is required' });
      if (bundle.length > MAX_EXTENSION_BYTES) {
        return reply.code(413).send({ error: 'bundle_too_large', limitBytes: MAX_EXTENSION_BYTES });
      }
      if (type !== 'plugin' && type !== 'skill')
        return reply.code(400).send({ error: 'invalid type' });
      if (
        !name ||
        name.length > 214 ||
        !(type === 'plugin' ? NPM_PACKAGE_NAME_RE : SKILL_NAME_RE).test(name)
      ) {
        return reply.code(400).send({ error: 'invalid name' });
      }
      if (type === 'plugin') {
        if (version === undefined || !VERSION_RE.test(version)) {
          return reply.code(400).send({ error: 'version (semver) is required' });
        }
      } else if (version !== undefined) {
        // 技能版本 = 服务端自增序号，客户端提供即契约违例
        return reply.code(400).send({ error: 'version is not accepted for skill' });
      }
      if (displayName !== undefined && displayName.length > 128) {
        return reply.code(400).send({ error: 'invalid displayName' });
      }
      if (description !== undefined && description.length > 1024) {
        return reply.code(400).send({ error: 'invalid description' });
      }
      if (origin !== 'original' && origin !== 'upstream')
        return reply.code(400).send({ error: 'invalid origin' });
      if (origin === 'upstream') {
        // upstream 必填 upstreamRepo（CHECK 约束的路由侧前置；追溯有真实处置价值）
        if (!upstreamRepo || upstreamRepo.length > 512) {
          return reply.code(400).send({ error: 'upstream_repo_required' });
        }
      } else {
        upstreamRepo = undefined; // original 时忽略提供值不存
      }
      if (upstreamVersion !== undefined && upstreamVersion.length > 64) {
        return reply.code(400).send({ error: 'invalid upstreamVersion' });
      }
      if (license !== undefined && license.length > 128) {
        return reply.code(400).send({ error: 'invalid license' });
      }
      let siblingPackages: string[] | null = null;
      if (siblingPackagesRaw !== undefined) {
        if (type === 'skill') {
          // 技能无家族关联包（单目录即全部内容）
          return reply.code(400).send({ error: 'siblingPackages is plugin-only' });
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(siblingPackagesRaw);
        } catch {
          return reply.code(400).send({ error: 'invalid siblingPackages' });
        }
        // JSON 数组：每项合法 npm 包名（含 214 上限）、彼此不重且不与主包名重
        if (
          !Array.isArray(parsed) ||
          parsed.some(
            (s) => typeof s !== 'string' || s.length > 214 || !NPM_PACKAGE_NAME_RE.test(s),
          )
        ) {
          return reply.code(400).send({ error: 'invalid siblingPackages' });
        }
        const names = parsed as string[];
        const seen = new Set<string>([name]);
        for (const s of names) {
          if (seen.has(s)) return reply.code(400).send({ error: 'invalid siblingPackages' });
          seen.add(s);
        }
        siblingPackages = names;
      }

      let egressHosts: string[] = [];
      if (egressHostsRaw !== undefined) {
        if (type === 'skill') {
          return reply.code(400).send({ error: 'egressHosts is plugin-only' });
        }
        let parsedHosts: unknown;
        try {
          parsedHosts = JSON.parse(egressHostsRaw);
        } catch {
          return reply.code(400).send({ error: 'invalid egressHosts' });
        }
        const validated = validateEgressHostLiterals(parsedHosts);
        if (validated === null) {
          return reply.code(400).send({ error: 'invalid egressHosts' });
        }
        egressHosts = validated;
      }

      const payload: SubmitPayload = {
        type,
        name,
        version,
        displayName,
        description,
        origin,
        upstreamRepo,
        upstreamVersion,
        license,
        siblingPackages,
        egressHosts,
        bundle,
        bundleSha: createHash('sha256').update(bundle).digest('hex'),
        submittedBy: req.account!.id,
      };

      // 并发兜底（有界重试，最多 1 次）：insert 撞 unique（条目 type+name / 版本 extensionId+version，
      // PG 23505）= 并发对方已先登记——重读最新状态重走判定一次（幂等/新版本/409）；
      // 再撞说明并发极高，按 409 返回让客户端稍后重放自愈。
      for (let attempt = 0; ; attempt++) {
        let outcome: RegisterOutcome;
        try {
          outcome = await attemptRegister(payload);
        } catch (err) {
          if ((err as { code?: string }).code === '23505') {
            if (attempt === 0) continue;
            return reply.code(409).send({ error: 'version_conflict' });
          }
          throw err;
        }
        if (outcome.kind === 'conflict') {
          return reply.code(409).send({ error: 'version_conflict' });
        }
        await refreshExtensionMeta(outcome.extensionId, payload);
        return {
          id: outcome.extensionId,
          type,
          name,
          version: outcome.version,
          sha256: outcome.sha256,
          size: outcome.size,
          status: outcome.status,
          idempotent: outcome.kind === 'idempotent',
        };
      }
    },
  );

  // ── 目录（匿名）──
  // 目录可见性 = 存在 published 版本（条目无独立状态列，派生查询——无双状态源）；
  // draft-only 条目不出现。每条目取最新 published 版本（createdAt desc；entitlement 同 selectDistinctOn 先例）。
  app.get('/api/extensions', async () => {
    const rows = await db
      .selectDistinctOn([extensions.id], {
        id: extensions.id,
        type: extensions.type,
        name: extensions.name,
        displayName: extensions.displayName,
        description: extensions.description,
        version: extensionVersions.version,
        sha256: extensionVersions.sha256,
        size: extensionVersions.bundleSize,
        createdAt: extensionVersions.createdAt,
      })
      .from(extensions)
      .innerJoin(extensionVersions, eq(extensionVersions.extensionId, extensions.id))
      .where(eq(extensionVersions.status, 'published'))
      .orderBy(extensions.id, desc(extensionVersions.createdAt));
    return {
      extensions: rows.map((r) => ({
        id: r.id,
        type: r.type,
        name: r.name,
        displayName: r.displayName,
        description: r.description,
        latest: {
          version: r.version,
          sha256: r.sha256,
          size: r.size,
          createdAt: r.createdAt.toISOString(),
          downloadUrl: `/api/extensions/${r.id}/versions/${encodeURIComponent(r.version)}/download`,
        },
      })),
    };
  });

  // ── 详情（可选认证）──
  // Bearer 会话且 role=admin → 全链视图（含提交者归因）；否则匿名视图（仅 published）。
  // resolveSession 失败/无头 = 匿名，不 401——详情对全员开放，认证只决定视图深度。
  app.get<{ Params: { id: string } }>('/api/extensions/:id', async (req, reply) => {
    const { id } = req.params;
    if (!UUID_RE.test(id)) return reply.code(400).send({ error: 'invalid_id' });

    let isAdminView = false;
    const header = req.headers.authorization;
    if (header?.startsWith('Bearer ')) {
      const account = await resolveSession(header.slice('Bearer '.length));
      if (account?.role === 'admin') isAdminView = true;
    }

    const entryRows = await db.select().from(extensions).where(eq(extensions.id, id)).limit(1);
    const entry = entryRows[0];
    if (!entry) return reply.code(404).send({ error: 'not_found' });

    // 版本链（createdAt desc）：匿名仅 published（draft-only 条目 404，不泄露登记细节）；admin 全链。
    // 归因 left join（submittedBy 无 FK，账号可能已删 → displayName 回落文案，GET /api/presets 同模式）。
    const rows = await db
      .select({
        version: extensionVersions.version,
        status: extensionVersions.status,
        sha256: extensionVersions.sha256,
        size: extensionVersions.bundleSize,
        createdAt: extensionVersions.createdAt,
        origin: extensionVersions.origin,
        upstreamRepo: extensionVersions.upstreamRepo,
        upstreamVersion: extensionVersions.upstreamVersion,
        license: extensionVersions.license,
        siblingPackages: extensionVersions.siblingPackages,
        submittedById: extensionVersions.submittedBy,
        submitterName: accounts.displayName,
        submitterUsername: accounts.username,
      })
      .from(extensionVersions)
      .leftJoin(accounts, eq(extensionVersions.submittedBy, accounts.id))
      .where(
        isAdminView
          ? eq(extensionVersions.extensionId, id)
          : and(eq(extensionVersions.extensionId, id), eq(extensionVersions.status, 'published')),
      )
      .orderBy(desc(extensionVersions.createdAt));
    if (rows.length === 0) return reply.code(404).send({ error: 'not_found' });

    return {
      id: entry.id,
      type: entry.type,
      name: entry.name,
      displayName: entry.displayName,
      description: entry.description,
      createdAt: entry.createdAt.toISOString(),
      updatedAt: entry.updatedAt.toISOString(),
      versions: rows.map((v) => {
        return {
          version: v.version,
          status: v.status,
          sha256: v.sha256,
          size: v.size,
          createdAt: v.createdAt.toISOString(),
          origin: v.origin,
          upstreamRepo: v.upstreamRepo,
          upstreamVersion: v.upstreamVersion,
          license: v.license,
          siblingPackages: v.siblingPackages,
          // 下载口子只对 published 开放（draft/unpublished 不泄露分发面）
          downloadUrl:
            v.status === 'published'
              ? `/api/extensions/${id}/versions/${encodeURIComponent(v.version)}/download`
              : null,
          // admin 视图额外归因（匿名响应无 submittedBy 字段）
          ...(isAdminView
            ? {
                submittedBy: {
                  id: v.submittedById,
                  displayName: v.submitterName ?? v.submitterUsername ?? '账号已删除',
                },
              }
            : {}),
        };
      }),
    };
  });

  // ── 匿名下载（对齐 desktop-packages/downloads.ts 纪律）──
  // 匿名不审计（分发决策）：无 DB 写、无遥测事件——不记录下载行为
  // （Fastify 基础请求完成日志属基础设施，与既有匿名 feed 路由同口径）。
  app.get<{ Params: { id: string; version: string } }>(
    '/api/extensions/:id/versions/:version/download',
    async (req, reply) => {
      const { id, version } = req.params;
      // 参数白名单先于一切查找：非法形态（含穿越尝试）一律 400，不触文件系统
      if (!UUID_RE.test(id) || !DOWNLOAD_VERSION_RE.test(version)) {
        return reply.code(400).send({ error: '非法参数' });
      }
      const rows = await db
        .select({ status: extensionVersions.status, bundlePath: extensionVersions.bundlePath })
        .from(extensionVersions)
        .where(and(eq(extensionVersions.extensionId, id), eq(extensionVersions.version, version)))
        .limit(1);
      const row = rows[0];
      // 404 不区分未登记/未发布/产物缺失（匿名面不泄露登记细节）
      if (!row || row.status !== 'published') {
        return reply.code(404).send({ error: '版本不存在或未发布' });
      }
      const absPath = extensionBundleAbsPath(row.bundlePath);
      let size: number;
      try {
        size = statSync(absPath).size;
      } catch {
        return reply.code(404).send({ error: '版本不存在或未发布' }); // 产物缺失（理论不可达）
      }
      reply.header('content-length', size); // 下载进度展示
      reply.type('application/x-tar');
      // 流式响应（Fastify 原生支持 Readable send），tar 最大 64 MiB 亦避免全量内存
      return reply.send(createReadStream(absPath));
    },
  );

  // ── 治理（publish / unpublish 版本状态机 + 插件机器底线）──
  // 独立模块（行数纪律）；经此处挂载，app.ts 零改动
  await extensionGovernRoutes(app);
}
