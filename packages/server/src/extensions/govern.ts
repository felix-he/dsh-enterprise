/**
 * @file 插件市场治理路由
 * @desc 版本粒度治理端点 + admin 观察面（admin 专属，经 extensionRoutes 挂载——app.ts 零改动）：
 *   GET /api/extensions/admin、DELETE /api/extensions/:id 与版本 publish / unpublish。
 *   publish 状态机：已 published 幂等返回（不重跑机器检查、不写库）；draft/unpublished 转
 *   published——插件先过机器底线（reviewPluginVersion 单一判定口径：红线违例 → 422
 *   「红线扫描未通过」；可解析且锚越界 → 422 incompatible_dsh；任一 422 短路不落库，
 *   检查失败无持久化副作用），技能零机器检查直接转（技能兜底 = 实名归因 + 下架止血）。
 *   unpublish 状态机：unpublished 幂等；published → unpublished（下架止血——目录派生
 *   可见性与下载口随版本状态自动收口）；draft → 400（未发布即无下架语义）。
 *   参数白名单镜像下载口（UUID + 插件 semver / 技能自增序号），拒绝穿越变体。
 *   admin 观察面：GET /api/extensions/admin 全条目枚举（含 draft-only——匿名目录仅 published、
 *   详情需已知条目 id，draft-only 条目此前不可发现）+ 版本链，纯 DB 字段零 tar 解包
 *   （无 dshhub / compatibilityCheck / downloadUrl——审核信息面走单版本 review 端点）。
 * @author felix-he
 */
import type { FastifyInstance } from 'fastify';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { accounts, extensions, extensionVersions } from '../db/schema.js';
import { requireAdmin } from '../auth/guard.js';
import { latestArtifactDesktopVersion } from '../updates/routes.js';
import { reviewPluginVersion } from './review.js';
import { reviewSkillVersion } from './skill-document.js';
import { getCloudHostClient } from '../cloud-homes/client.js';
import { buildPublishedPluginSearchRows, rankAndLimitPluginSearch } from './plugin-search.js';
import { planDeleteExtension } from './delete-decision.js';
import { purgeExtensionBundles } from './store.js';

// 参数白名单镜像下载口（routes.ts 同式）：条目 id UUID；版本段 = 插件 semver 或技能自增序号
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DOWNLOAD_VERSION_RE = /^(?:\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?|\d+)$/;

/**
 * 版本行定位（join 条目取 type/name——响应字段与插件闸门判定共用）
 * @param id 条目 id（调用前已过 UUID 白名单）
 * @param version 版本段（调用前已过版本白名单）
 * @returns 版本行（type/name/status/bundlePath）；版本不存在返回 null
 */
async function locateVersion(
  id: string,
  version: string,
): Promise<{
  type: 'plugin' | 'skill';
  name: string;
  status: 'draft' | 'published' | 'unpublished';
  bundlePath: string;
  sha256: string;
} | null> {
  const rows = await db
    .select({
      type: extensions.type,
      name: extensions.name,
      status: extensionVersions.status,
      bundlePath: extensionVersions.bundlePath,
      sha256: extensionVersions.sha256,
    })
    .from(extensionVersions)
    .innerJoin(extensions, eq(extensionVersions.extensionId, extensions.id))
    .where(and(eq(extensionVersions.extensionId, id), eq(extensionVersions.version, version)))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * 版本状态翻转 + 条目 updatedAt 联动（事务；presets publish 同构——治理动作反映条目变更时间，
 * 目录可见性派生自版本状态故无条目状态列可联动）
 * @param id 条目 id
 * @param version 版本段
 * @param status 目标状态（published / unpublished）
 */
async function flipVersionStatus(
  id: string,
  version: string,
  status: 'published' | 'unpublished',
): Promise<boolean> {
  return db.transaction(async (tx) => {
    // 与条目删除使用相同的父行锁顺序，避免并发发布与删除越过状态校验。
    const entryRows = await tx
      .select({ id: extensions.id })
      .from(extensions)
      .where(eq(extensions.id, id))
      .for('update')
      .limit(1);
    if (entryRows.length === 0) return false;

    const updatedVersions = await tx
      .update(extensionVersions)
      .set({ status })
      .where(and(eq(extensionVersions.extensionId, id), eq(extensionVersions.version, version)))
      .returning({ id: extensionVersions.id });
    if (updatedVersions.length === 0) return false;

    await tx.update(extensions).set({ updatedAt: new Date() }).where(eq(extensions.id, id));
    return true;
  });
}

/**
 * 插件市场治理路由注册（admin 列表观察面 + 发布、下架与条目删除）
 * @param app Fastify 实例
 */
export async function extensionGovernRoutes(app: FastifyInstance): Promise<void> {
  // ── admin 列表（管理页数据源）──
  // 全条目枚举（含 draft-only）+ 版本链；条目按 updatedAt desc（最近治理动作在前）、
  // 版本按 createdAt desc（与详情端点一致）。归因 left join accounts 与详情端点同模式
  // （submittedBy 无 FK，账号可能已删 → displayName 回落 username，再回落文案）。
  // 纯 DB 字段零 tar 解包：无 dshhub / compatibilityCheck / downloadUrl（审核信息面与
  // 下载口按需走详情端点，列表渲染不做逐版本解包扫描）。
  app.get<{ Querystring: { q?: string; type?: string; published?: string } }>(
    '/api/extensions/admin',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const entryRows = await db.select().from(extensions).orderBy(desc(extensions.updatedAt));
      const versionRows = await db
        .select({
          extensionId: extensionVersions.extensionId,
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
        .orderBy(desc(extensionVersions.createdAt));
      // 版本行按条目归组（全局 createdAt desc → 组内天然保持 createdAt desc）
      const versionsByEntry = new Map<string, typeof versionRows>();
      for (const row of versionRows) {
        const list = versionsByEntry.get(row.extensionId);
        if (list) list.push(row);
        else versionsByEntry.set(row.extensionId, [row]);
      }
      const q = (typeof req.query.q === 'string' ? req.query.q : '').trim();
      if (q) {
        const typeParam = req.query.type;
        if (typeParam !== undefined && typeParam !== 'plugin') {
          return reply.code(400).send({ error: '非法参数' });
        }
        const publishedParam = req.query.published;
        if (publishedParam !== undefined && publishedParam !== '1') {
          return reply.code(400).send({ error: '非法参数' });
        }
        const searchable = buildPublishedPluginSearchRows(entryRows, versionsByEntry);
        return { extensions: rankAndLimitPluginSearch(searchable, q, 8) };
      }

      return {
        extensions: entryRows.map((entry) => ({
          id: entry.id,
          type: entry.type,
          name: entry.name,
          displayName: entry.displayName,
          description: entry.description,
          createdAt: entry.createdAt.toISOString(),
          updatedAt: entry.updatedAt.toISOString(),
          versions: (versionsByEntry.get(entry.id) ?? []).map((v) => ({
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
            submittedBy: {
              id: v.submittedById,
              displayName: v.submitterName ?? v.submitterUsername ?? '账号已删除',
            },
          })),
        })),
      };
    },
  );

  // ── 永久删除（仅条目下所有版本均未上架）──
  app.delete<{ Params: { id: string } }>(
    '/api/extensions/:id',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const { id } = req.params;
      if (!UUID_RE.test(id)) return reply.code(400).send({ error: '非法参数' });

      const result = await db.transaction(async (tx) => {
        // 父行先锁定，串行化本次删除与新版本登记、版本状态翻转。
        const entryRows = await tx
          .select({ id: extensions.id })
          .from(extensions)
          .where(eq(extensions.id, id))
          .for('update')
          .limit(1);
        if (entryRows.length === 0) return { kind: 'not-found' as const };

        const versions = await tx
          .select({ status: extensionVersions.status })
          .from(extensionVersions)
          .where(eq(extensionVersions.extensionId, id))
          .for('update');
        const plan = planDeleteExtension({
          exists: true,
          statuses: versions.map((row) => row.status),
        });
        if (plan.kind !== 'delete') return plan;

        // 显式删除子行，以便用 RETURNING 得到需要从磁盘清理的完整版本集合。
        const removedVersions = await tx
          .delete(extensionVersions)
          .where(eq(extensionVersions.extensionId, id))
          .returning({ bundlePath: extensionVersions.bundlePath });
        const removedEntries = await tx
          .delete(extensions)
          .where(eq(extensions.id, id))
          .returning({ id: extensions.id });
        if (removedEntries.length === 0)
          throw new Error('extension row disappeared during deletion');

        return {
          kind: 'delete' as const,
          bundlePaths: removedVersions.map((row) => row.bundlePath),
        };
      });

      if (result.kind === 'not-found') return reply.code(404).send({ error: '扩展条目不存在' });
      if (result.kind === 'must-unpublish') {
        return reply.code(409).send({ error: '请先下架该条目的所有已上架版本，再永久删除' });
      }

      const failedBundleCount = await purgeExtensionBundles(result.bundlePaths);
      return {
        id,
        deleted: true,
        ...(failedBundleCount > 0
          ? {
              warning: `条目已删除，但 ${failedBundleCount} 个存储包未能清理，请检查服务端 DATA_DIR`,
            }
          : {}),
      };
    },
  );

  // ── 单版本审核面（admin，按版本解包；详情列表不再逐版本解包）──
  app.get<{ Params: { id: string; version: string } }>(
    '/api/extensions/:id/versions/:version/review',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const { id, version } = req.params;
      if (!UUID_RE.test(id) || !DOWNLOAD_VERSION_RE.test(version)) {
        return reply.code(400).send({ error: '非法参数' });
      }
      const row = await locateVersion(id, version);
      if (!row) return reply.code(404).send({ error: '版本不存在' });

      if (row.type === 'plugin') {
        const anchor = await latestArtifactDesktopVersion();
        const review = await reviewPluginVersion(row.bundlePath, row.sha256, anchor);
        return {
          scan: review.scan,
          violations: review.violations,
          dshhub: review.dshhub,
          compatibilityCheck: review.compatibilityCheck,
        };
      }

      const skillDocument = await reviewSkillVersion(row.bundlePath, row.name, row.sha256);
      return { skillDocument };
    },
  );

  // ── 发布（机器底线先行）──
  app.post<{ Params: { id: string; version: string } }>(
    '/api/extensions/:id/versions/:version/publish',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const { id, version } = req.params;
      // 参数白名单先于一切查找（对齐下载口）：非法形态（含穿越尝试）一律 400，不触机器检查
      if (!UUID_RE.test(id) || !DOWNLOAD_VERSION_RE.test(version)) {
        return reply.code(400).send({ error: '非法参数' });
      }
      const row = await locateVersion(id, version);
      if (!row) return reply.code(404).send({ error: '版本不存在' });

      // 已 published 幂等：不重跑机器检查、不写库（无副作用幂等）
      if (row.status === 'published') {
        return {
          id,
          type: row.type,
          name: row.name,
          version,
          status: 'published',
          idempotent: true,
        };
      }

      // 插件机器底线（技能零检查）：红线先于兼容性（更廉价的确定性闸门在前）；
      // 任一道 422 即短路，版本保持原状态（先检查后写库，检查失败无持久化副作用）
      if (row.type === 'plugin') {
        const anchor = await latestArtifactDesktopVersion();
        const review = await reviewPluginVersion(row.bundlePath, row.sha256, anchor);
        if (review.violations.length > 0) {
          return reply.code(422).send({ error: '红线扫描未通过', violations: review.violations });
        }
        const check = review.compatibilityCheck;
        if (check.parsed && check.satisfied === false) {
          return reply.code(422).send({
            error: 'incompatible_dsh',
            declared: check.range,
            anchor: check.anchor,
          });
        }
      }

      const updated = await flipVersionStatus(id, version, 'published');
      if (!updated) return reply.code(404).send({ error: '版本不存在' });
      return { id, type: row.type, name: row.name, version, status: 'published' };
    },
  );

  // ── 下架（止血）──
  app.post<{ Params: { id: string; version: string } }>(
    '/api/extensions/:id/versions/:version/unpublish',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const { id, version } = req.params;
      if (!UUID_RE.test(id) || !DOWNLOAD_VERSION_RE.test(version)) {
        return reply.code(400).send({ error: '非法参数' });
      }
      const row = await locateVersion(id, version);
      if (!row) return reply.code(404).send({ error: '版本不存在' });

      // unpublished 幂等：不写库；插件与技能双适用（技能兜底 = 实名归因 + 下架止血）
      if (row.status === 'unpublished') {
        if (row.type === 'plugin') {
          await getCloudHostClient()
            .sweepUnpublishedPlugin(row.name, version)
            .catch(() => undefined);
        }
        return {
          id,
          type: row.type,
          name: row.name,
          version,
          status: 'unpublished',
          idempotent: true,
        };
      }
      // draft 无下架语义：未发布即无分发面可收
      if (row.status === 'draft') {
        return reply.code(400).send({ error: 'draft 版本未发布，无下架语义' });
      }

      const updated = await flipVersionStatus(id, version, 'unpublished');
      if (!updated) return reply.code(404).send({ error: '版本不存在' });
      if (row.type === 'plugin') {
        await getCloudHostClient()
          .sweepUnpublishedPlugin(row.name, version)
          .catch(() => undefined);
      }
      return { id, type: row.type, name: row.name, version, status: 'unpublished' };
    },
  );
}
