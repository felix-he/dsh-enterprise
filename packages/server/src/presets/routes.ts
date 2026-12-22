/**
 * @file preset 登记与权益路由
 * @desc preset 登记通道（机器 token + 账号 ENTERPRISE_SUBMIT 凭据）与权益清单薄层：
 *   POST /api/machines（admin）；POST /api/presets/:presetId/versions（machine token 或 ENTERPRISE_SUBMIT，
 *   multipart——登记核心见 register.ts）；POST /api/presets/submit-credentials（铸造）+
 *   GET/PUT /api/presets/submit-grants + admin 凭据治理；GET /api/presets（用户）；
 *   GET/PUT /api/admin/presets/:presetId/grants（admin，按账号授予/收回已发布专家）；
 *   GET /api/entitlement（用户，按权益清单协议拼装）。
 * @author felix-he
 */
import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { Static, Type } from '@sinclair/typebox';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { uuidv7 } from '@dsh-enterprise/shared';
import { db } from '../db/index.js';
import {
  accounts,
  artifacts,
  machines,
  presetGrants,
  presetVersions,
  presets,
  userCopies,
} from '../db/schema.js';
import {
  ENTERPRISE_PUBLISH_PRESET_ID,
  authorFromSubmissions,
  shouldApplyAuthorGrant,
  visiblePresetIds,
} from './access.js';
import { maxEntitlementRevision } from './entitlement-revision.js';
import {
  getSubmitAllowlist,
  listSubmitCredentials,
  mintSubmitCredential,
  revokeSubmitCredentialById,
  setSubmitAllowlist,
} from '../auth/submit-credentials.js';
import { requireUserOrCloudHost } from '../auth/cloud-host-guard.js';
import { requireAdmin, requireMachineOrSubmitter, requireUser } from '../auth/guard.js';
import { sha256Hex } from '../auth/session.js';
import { purgeBundles, readBundleFileSync } from './bundle-store.js';
import { planDeletePreset } from './delete-decision.js';
import {
  buildPresetVersionDetail,
  pickDisplayPresetVersion,
  projectPresetProfile,
} from './version-detail.js';
import { registerPresetVersion } from './register.js';
import { signingPublicKey } from '../artifacts/routes.js';
import { latestArtifactDesktopVersion } from '../updates/routes.js';
import { getKbEntitlement } from '../kb/entitlement.js';

const createMachineBody = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 128 }),
});

const UUID_RE = /^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$/;

/**
 * preset 域路由注册
 * @param app Fastify 实例
 */ export async function presetRoutes(app: FastifyInstance): Promise<void> {
  app.post<{ Body: Static<typeof createMachineBody> }>(
    '/api/machines',
    { preHandler: requireAdmin, schema: { body: createMachineBody } },
    async (req) => {
      const token = randomBytes(32).toString('base64url');
      const id = uuidv7();
      await db.insert(machines).values({
        id,
        name: req.body.name,
        apiTokenHash: sha256Hex(token),
      });
      // token 仅此一次返回
      return { machineId: id, name: req.body.name, token };
    },
  );

  // ── 上传登记（双通道：machine token = 脚本/CI 零回归；ENTERPRISE_SUBMIT = 账号通道）──
  // 提交恒为 draft：publish 决策在治理端 admin 工作流（本端点不产生 published）
  app.post(
    '/api/presets/:presetId/versions',
    { preHandler: requireMachineOrSubmitter },
    async (req, reply) => {
      const presetId = (req.params as { presetId: string }).presetId;
      if (!/^[@0-9A-Za-z][0-9A-Za-z._/-]{0,63}$/.test(presetId)) {
        return reply.code(400).send({ error: 'invalid presetId' });
      }

      const parts = req.parts();
      let version = '';
      let patchYaml = '';
      let parentVersionId: string | null = null;
      let bundle: Buffer | null = null;
      for await (const part of parts) {
        if (part.type === 'file') {
          if (part.fieldname !== 'bundle')
            return reply.code(400).send({ error: 'unexpected file field' });
          bundle = Buffer.from(await part.toBuffer());
        } else {
          if (part.fieldname === 'version') version = String(part.value);
          else if (part.fieldname === 'patchYaml') patchYaml = String(part.value);
          else if (part.fieldname === 'parentVersionId') parentVersionId = String(part.value);
        }
      }

      // 登记核心（幂等三查 / 红线 / 谱系 / 落盘 + 事务）见 register.ts；失败变体直接转发状态码与响应体
      const result = await registerPresetVersion({
        presetId,
        version,
        patchYaml,
        parentVersionId,
        bundle,
        account: req.account,
      });
      if (!result.ok) return reply.code(result.status).send(result.body);
      return result.body;
    },
  );

  // ── ENTERPRISE_SUBMIT 凭据链（与 KCT 链同构）──
  // 铸造（Bearer 会话；admin 或白名单账号）：明文 token 仅此一次返回，不落日志（凭据纪律）
  app.post('/api/presets/submit-credentials', { preHandler: requireUser }, async (req, reply) => {
    const minted = await mintSubmitCredential(req.account!.id);
    if (!minted) {
      return reply.code(403).send({ error: 'no_submit_grant' });
    }
    return { token: minted.token, expiresAt: minted.expiresAt.toISOString() };
  });

  // 白名单治理（admin）：GET 查询 / PUT 全量替换（「联系管理员开通提交权限」的开通面）
  const grantsBody = Type.Object({
    usernames: Type.Array(Type.String({ minLength: 1, maxLength: 64 }), { maxItems: 1000 }),
  });

  app.get('/api/presets/submit-grants', { preHandler: requireAdmin }, async () => {
    return { usernames: await getSubmitAllowlist() };
  });

  app.put<{ Body: Static<typeof grantsBody> }>(
    '/api/presets/submit-grants',
    { preHandler: requireAdmin, schema: { body: grantsBody } },
    async (req, reply) => {
      const usernames = req.body.usernames;
      // 仅校验用户名存在（防手误授空）：禁用账号可保留授权——重新启用即恢复可用，
      // 铸造/校验链自身会拒绝禁用账号（resolveSubmitCredential 每请求核 disabledAt）
      const known = await db.select({ username: accounts.username }).from(accounts);
      const knownSet = new Set(known.map((k) => k.username));
      const unknown = usernames.filter((u) => !knownSet.has(u));
      if (unknown.length > 0) {
        return reply.code(400).send({ error: 'unknown_usernames', usernames: unknown });
      }
      const normalized = await setSubmitAllowlist(usernames);
      return { ok: true, usernames: normalized };
    },
  );

  // 凭据治理（admin）：列表（status 派生，无哈希）+ 撤销（设备丢失/凭据泄露即时切断）
  app.get('/api/presets/submit-credentials/admin', { preHandler: requireAdmin }, async () => {
    return { credentials: await listSubmitCredentials() };
  });

  app.delete(
    '/api/presets/submit-credentials/:id',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!UUID_RE.test(id)) return reply.code(400).send({ error: 'invalid_id' });
      const result = await revokeSubmitCredentialById(id);
      if (result === 'missing') return reply.code(404).send({ error: 'not_found' });
      return { id, revoked: true };
    },
  );

  app.get('/api/presets', { preHandler: requireUser }, async () => {
    const rows = await db
      .select({
        presetId: presets.presetId,
        displayName: presets.displayName,
        status: presets.status,
        version: presetVersions.version,
        versionStatus: presetVersions.status,
        sha256: presetVersions.bundleSha256,
        patchYaml: presetVersions.patchYaml,
        createdAt: presetVersions.createdAt,
        submittedById: presetVersions.submittedBy,
        submitterName: accounts.displayName,
        submitterUsername: accounts.username,
      })
      .from(presets)
      .leftJoin(presetVersions, eq(presetVersions.presetId, presets.presetId))
      .leftJoin(accounts, eq(presetVersions.submittedBy, accounts.id));
    const map = new Map<
      string,
      {
        presetId: string;
        displayName: string;
        status: string;
        versions: {
          version: string;
          status: string;
          sha256: string;
          createdAt: string;
          submittedBy: string | null;
        }[];
        profile: { name: string | null; description: string | null } | null;
      }
    >();
    const patchByVersion = new Map<string, string>();
    for (const row of rows) {
      let entry = map.get(row.presetId);
      if (!entry) {
        entry = {
          presetId: row.presetId,
          displayName: row.displayName,
          status: row.status,
          versions: [],
          profile: null,
        };
        map.set(row.presetId, entry);
      }
      if (row.version) {
        if (row.patchYaml) {
          patchByVersion.set(`${row.presetId}\0${row.version}`, row.patchYaml);
        }
        entry.versions.push({
          version: row.version,
          status: row.versionStatus ?? 'draft',
          sha256: row.sha256 ?? '',
          createdAt: (row.createdAt ?? new Date()).toISOString(),
          // 提交者展示名（displayName 优先回落 username，账号已删标注）；null = 机器通道（脚本/CI 上报）
          submittedBy: row.submittedById
            ? (row.submitterName ?? row.submitterUsername ?? '账号已删除')
            : null,
        });
      }
    }
    for (const entry of map.values()) {
      const display = pickDisplayPresetVersion(entry.versions);
      const patchYaml = display
        ? patchByVersion.get(`${entry.presetId}\0${display.version}`)
        : undefined;
      entry.profile = patchYaml !== undefined ? projectPresetProfile(patchYaml) : null;
    }
    return { presets: [...map.values()] };
  });

  app.get(
    '/api/admin/presets/:presetId/versions/:version',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const { presetId, version } = req.params as { presetId: string; version: string };
      const rows = await db
        .select({
          presetId: presetVersions.presetId,
          version: presetVersions.version,
          status: presetVersions.status,
          bundleSha256: presetVersions.bundleSha256,
          bundleSize: presetVersions.bundleSize,
          bundlePath: presetVersions.bundlePath,
          patchYaml: presetVersions.patchYaml,
          parentVersionId: presetVersions.parentVersionId,
          createdAt: presetVersions.createdAt,
          submittedById: presetVersions.submittedBy,
          submitterName: accounts.displayName,
          submitterUsername: accounts.username,
        })
        .from(presetVersions)
        .leftJoin(accounts, eq(presetVersions.submittedBy, accounts.id))
        .where(and(eq(presetVersions.presetId, presetId), eq(presetVersions.version, version)))
        .limit(1);
      const row = rows[0];
      if (!row) return reply.code(404).send({ error: 'preset 版本不存在' });
      const submittedBy = row.submittedById
        ? (row.submitterName ?? row.submitterUsername ?? '账号已删除')
        : null;
      return buildPresetVersionDetail(
        {
          presetId: row.presetId,
          version: row.version,
          status: row.status,
          bundleSha256: row.bundleSha256,
          bundleSize: row.bundleSize,
          bundlePath: row.bundlePath,
          patchYaml: row.patchYaml,
          parentVersionId: row.parentVersionId,
          createdAt: row.createdAt,
        },
        submittedBy,
      );
    },
  );

  // preset bundle 下载（客户端物化通道）
  app.get(
    '/api/presets/:presetId/versions/:version/download',
    { preHandler: requireUserOrCloudHost },
    async (req, reply) => {
      const { presetId, version } = req.params as { presetId: string; version: string };
      const rows = await db
        .select()
        .from(presetVersions)
        .where(and(eq(presetVersions.presetId, presetId), eq(presetVersions.version, version)))
        .limit(1);
      const row = rows[0];
      if (!row) return reply.code(404).send({ error: 'preset 版本不存在' });
      const tarBuffer = readBundleFileSync(row.bundlePath);
      if (!tarBuffer) return reply.code(404).send({ error: 'preset 版本不存在' });
      return reply.type('application/x-tar').send(tarBuffer);
    },
  );

  // ── 专家治理工作流（三层治理模型：专家轻治理——发布审核 + 禁用开关）──
  // 发布粒度 = 版本级（审核对象是内容体即版本；preset 联动 published）
  app.post(
    '/api/presets/:presetId/versions/:version/publish',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const { presetId, version } = req.params as { presetId: string; version: string };
      const rows = await db
        .select({ id: presetVersions.id, status: presetVersions.status })
        .from(presetVersions)
        .where(and(eq(presetVersions.presetId, presetId), eq(presetVersions.version, version)))
        .limit(1);
      const v = rows[0];
      if (!v) return reply.code(404).send({ error: 'preset 版本不存在' });
      if (v.status === 'published') {
        return { presetId, version, status: 'published', idempotent: true };
      }
      await db.transaction(async (tx) => {
        await tx
          .update(presetVersions)
          .set({ status: 'published' })
          .where(eq(presetVersions.id, v.id));
        const versions = await tx
          .select({
            submittedBy: presetVersions.submittedBy,
            createdAt: presetVersions.createdAt,
          })
          .from(presetVersions)
          .where(eq(presetVersions.presetId, presetId));
        const presetRow = (
          await tx
            .select({ authorGrantApplied: presets.authorGrantApplied })
            .from(presets)
            .where(eq(presets.presetId, presetId))
            .limit(1)
        )[0];
        const authorId = authorFromSubmissions(versions);
        const grantAuthor = shouldApplyAuthorGrant(
          authorId,
          presetRow?.authorGrantApplied ?? false,
        );
        if (grantAuthor && authorId) {
          await tx
            .insert(presetGrants)
            .values({ presetId, accountId: authorId })
            .onConflictDoNothing();
        }
        await tx
          .update(presets)
          .set({
            status: 'published',
            updatedAt: new Date(),
            ...(grantAuthor ? { authorGrantApplied: true } : {}),
          })
          .where(eq(presets.presetId, presetId));
      });
      return { presetId, version, status: 'published' };
    },
  );

  // 禁用开关：entitlement 立即剔除（已发布专家仍须账号授权）
  app.post('/api/presets/:presetId/disable', { preHandler: requireAdmin }, async (req, reply) => {
    const { presetId } = req.params as { presetId: string };
    const rows = await db
      .select({ id: presets.id, status: presets.status })
      .from(presets)
      .where(eq(presets.presetId, presetId))
      .limit(1);
    const p = rows[0];
    if (!p) return reply.code(404).send({ error: 'preset 不存在' });
    if (p.status === 'disabled') {
      return { presetId, status: 'disabled', idempotent: true };
    }
    await db
      .update(presets)
      .set({ status: 'disabled', updatedAt: new Date() })
      .where(eq(presets.id, p.id));
    return { presetId, status: 'disabled' };
  });

  // 恢复：仅 disabled 可恢复（draft 须走版本 publish，禁止绕过审核）
  app.post('/api/presets/:presetId/enable', { preHandler: requireAdmin }, async (req, reply) => {
    const { presetId } = req.params as { presetId: string };
    const rows = await db
      .select({ id: presets.id, status: presets.status })
      .from(presets)
      .where(eq(presets.presetId, presetId))
      .limit(1);
    const p = rows[0];
    if (!p) return reply.code(404).send({ error: 'preset 不存在' });
    if (p.status === 'published') {
      return { presetId, status: 'published', idempotent: true };
    }
    if (p.status === 'draft') {
      return reply
        .code(400)
        .send({ error: 'draft preset 须先发布版本（publish），不可直接 enable' });
    }
    await db
      .update(presets)
      .set({ status: 'published', updatedAt: new Date() })
      .where(eq(presets.id, p.id));
    return { presetId, status: 'published' };
  });

  // 永久删除：草稿与已禁用专家可删，仍发布中的专家须先禁用。
  app.delete('/api/presets/:presetId', { preHandler: requireAdmin }, async (req, reply) => {
    const { presetId } = req.params as { presetId: string };
    if (!/^[@0-9A-Za-z][0-9A-Za-z._/-]{0,63}$/.test(presetId)) {
      return reply.code(400).send({ error: 'invalid presetId' });
    }

    const result = await db.transaction(async (tx) => {
      const presetRows = await tx
        .select({ presetId: presets.presetId, status: presets.status })
        .from(presets)
        .where(eq(presets.presetId, presetId))
        .for('update')
        .limit(1);
      const preset = presetRows[0];
      if (!preset) return { kind: 'not-found' as const };

      const versions = await tx
        .select({ status: presetVersions.status })
        .from(presetVersions)
        .where(eq(presetVersions.presetId, presetId))
        .for('update');
      const plan = planDeletePreset({
        exists: true,
        status: preset.status,
        versionStatuses: versions.map((version) => version.status),
      });
      if (plan.kind !== 'delete') return plan;

      const removedVersions = await tx
        .delete(presetVersions)
        .where(eq(presetVersions.presetId, presetId))
        .returning({ bundlePath: presetVersions.bundlePath });
      await tx.delete(presetGrants).where(eq(presetGrants.presetId, presetId));
      const removedPresets = await tx
        .delete(presets)
        .where(eq(presets.presetId, presetId))
        .returning({ presetId: presets.presetId });
      if (removedPresets.length === 0) throw new Error('preset row disappeared during deletion');

      return {
        kind: 'delete' as const,
        bundlePaths: removedVersions.map((version) => version.bundlePath),
      };
    });

    if (result.kind === 'not-found') return reply.code(404).send({ error: 'preset 不存在' });
    if (result.kind === 'must-be-draft') {
      return reply.code(409).send({ error: '已发布专家不可直接删除，请先禁用' });
    }
    if (result.kind === 'must-preserve-history') {
      return reply.code(409).send({ error: '含已发布版本的草稿专家不可删除' });
    }

    const failedBundleCount = await purgeBundles(result.bundlePaths);
    return {
      presetId,
      deleted: true,
      ...(failedBundleCount > 0
        ? { warning: `专家已删除，但 ${failedBundleCount} 个存储包未能清理，请检查服务端 DATA_DIR` }
        : {}),
    };
  });

  const presetAccessBody = Type.Object({
    accountIds: Type.Array(Type.String({ minLength: 1, maxLength: 64 }), { maxItems: 1000 }),
  });

  app.get(
    '/api/admin/presets/:presetId/grants',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const { presetId } = req.params as { presetId: string };
      const preset = (
        await db
          .select({ presetId: presets.presetId })
          .from(presets)
          .where(eq(presets.presetId, presetId))
          .limit(1)
      )[0];
      if (!preset) return reply.code(404).send({ error: 'preset 不存在' });
      const versions = await db
        .select({
          submittedBy: presetVersions.submittedBy,
          createdAt: presetVersions.createdAt,
        })
        .from(presetVersions)
        .where(eq(presetVersions.presetId, presetId));
      const grants = await db
        .select({ accountId: presetGrants.accountId })
        .from(presetGrants)
        .where(eq(presetGrants.presetId, presetId));
      return {
        authorId: authorFromSubmissions(versions),
        accountIds: grants.map((grant) => grant.accountId),
      };
    },
  );

  app.put<{ Body: Static<typeof presetAccessBody> }>(
    '/api/admin/presets/:presetId/grants',
    { preHandler: requireAdmin, schema: { body: presetAccessBody } },
    async (req, reply) => {
      const { presetId } = req.params as { presetId: string };
      const preset = (
        await db
          .select({ presetId: presets.presetId })
          .from(presets)
          .where(eq(presets.presetId, presetId))
          .limit(1)
      )[0];
      if (!preset) return reply.code(404).send({ error: 'preset 不存在' });
      const accountIds = [...new Set(req.body.accountIds)];
      if (accountIds.some((id) => !UUID_RE.test(id))) {
        return reply.code(400).send({ error: '账号 id 无效' });
      }
      if (accountIds.length > 0) {
        const found = await db
          .select({ id: accounts.id })
          .from(accounts)
          .where(inArray(accounts.id, accountIds));
        if (found.length !== accountIds.length) {
          return reply.code(400).send({ error: '账号不存在' });
        }
      }
      await db.transaction(async (tx) => {
        await tx.delete(presetGrants).where(eq(presetGrants.presetId, presetId));
        if (accountIds.length > 0) {
          await tx
            .insert(presetGrants)
            .values(accountIds.map((accountId) => ({ presetId, accountId })));
        }
        await tx
          .update(presets)
          .set({ authorGrantApplied: true, updatedAt: new Date() })
          .where(eq(presets.presetId, presetId));
      });
      const versions = await db
        .select({
          submittedBy: presetVersions.submittedBy,
          createdAt: presetVersions.createdAt,
        })
        .from(presetVersions)
        .where(eq(presetVersions.presetId, presetId));
      return { authorId: authorFromSubmissions(versions), accountIds };
    },
  );

  // 权益清单：published 且当前账号已授权的专家 + 个人副本 + 发行物指针 + 验签公钥
  app.get('/api/entitlement', { preHandler: requireUser }, async (req) => {
    // 每 preset 只发最新 published 版本（版本升级语义；历史版本全量下发会导致
    // 客户端双块叠加 + 物化顺序不确定——dogfood 实测缺陷）
    const rows = await db
      .selectDistinctOn([presets.presetId], {
        presetId: presets.presetId,
        version: presetVersions.version,
        patchYaml: presetVersions.patchYaml,
        sha256: presetVersions.bundleSha256,
        updatedAt: presets.updatedAt,
        createdAt: presetVersions.createdAt,
      })
      .from(presets)
      .innerJoin(presetVersions, eq(presetVersions.presetId, presets.presetId))
      .where(and(eq(presets.status, 'published'), eq(presetVersions.status, 'published')))
      .orderBy(presets.presetId, desc(presetVersions.createdAt));

    // 发行物指针：最新 registered 版本
    const artifactRows = await db
      .select({
        artifactId: artifacts.artifactId,
        version: artifacts.version,
        manifestSha256: artifacts.manifestSha256,
        createdAt: artifacts.createdAt,
      })
      .from(artifacts)
      .where(eq(artifacts.status, 'registered'))
      .orderBy(desc(artifacts.createdAt))
      .limit(1);
    const latest = artifactRows[0];

    // 个人副本（账号私有；patch 取源版本——副本继承源 preset 的 ③ 层声明）
    const copyRows = await db
      .select({
        copyId: userCopies.copyId,
        displayName: userCopies.displayName,
        sha256: userCopies.bundleSha256,
        version: userCopies.sourceVersion,
        patch: presetVersions.patchYaml,
      })
      .from(userCopies)
      .innerJoin(presetVersions, eq(userCopies.parentVersionId, presetVersions.id))
      .where(eq(userCopies.accountId, req.account!.id));

    // KB 授权装配（权益清单协议 kb 字段）：已登录恒有 kb（vaults 可空）+ 授权时间戳参与 revision 派生
    const { kb, maxGrantTs } = await getKbEntitlement(req.account!.id);

    // revision：以 preset/发行物/KB 授权变更时间戳取最大值。
    // 最新已登记发行物的 createdAt 仍参与最大值——仅重登记发行物（preset/KB 均未动）时 revision 亦须变化，
    // 启动器检测才能凭 revision 感知内容更新。
    // 另纳入「曾有 published 版本、现 status=disabled」专家的 presets.updatedAt（不进 presets[]）——
    // 治理禁用后启动器凭 revision 感知内容更新；无已发布版本的禁用专家（如草稿禁用）不参与。
    const accountGrants = await db
      .select({ presetId: presetGrants.presetId, createdAt: presetGrants.createdAt })
      .from(presetGrants)
      .where(eq(presetGrants.accountId, req.account!.id));

    const disabledPresetRows = await db
      .select({ presetId: presets.presetId, updatedAt: presets.updatedAt })
      .from(presets)
      .where(eq(presets.status, 'disabled'));
    const publishedVersionPresetRows = await db
      .select({ presetId: presetVersions.presetId })
      .from(presetVersions)
      .where(eq(presetVersions.status, 'published'));
    const publishedVersionPresetIds = new Set(
      publishedVersionPresetRows.map((row) => row.presetId),
    );
    const disabledPublishedUpdatedAtMs = disabledPresetRows
      .filter((row) => publishedVersionPresetIds.has(row.presetId))
      .map((row) => row.updatedAt.getTime());

    const visibleIds = new Set(
      visiblePresetIds(
        rows.map((row) => row.presetId),
        req.account!.id,
        accountGrants.map((grant) => ({
          presetId: grant.presetId,
          accountId: req.account!.id,
        })),
      ),
    );
    const visibleRows = rows.filter(
      (row) => row.presetId !== ENTERPRISE_PUBLISH_PRESET_ID && visibleIds.has(row.presetId),
    );

    const revision = maxEntitlementRevision({
      publishedRowTimestampsMs: rows.flatMap((r) => [r.updatedAt.getTime(), r.createdAt.getTime()]),
      grantCreatedAtMs: accountGrants.map((grant) => grant.createdAt.getTime()),
      kbGrantMaxTsMs: maxGrantTs,
      artifactCreatedAtMs: latest?.createdAt.getTime() ?? 0,
      disabledPublishedPresetUpdatedAtMs: disabledPublishedUpdatedAtMs,
    });

    // 发行物要求的桌面版本（entitlement 增补的启动器检测信号）：latestArtifactDesktopVersion 与 feed 漂移 /
    // 发布 behind 拦截同源取数；向后兼容增补字段（无发行物 / 清单缺失为 null，既有消费方无感）
    const artifactDesktopVersion = await latestArtifactDesktopVersion();

    return {
      format: 'dsh-enterprise-entitlement',
      specVersion: 1,
      revision,
      issuedAt: new Date().toISOString(),
      userId: req.account!.id,
      artifact: latest
        ? {
            artifactId: latest.artifactId,
            version: latest.version,
            manifestSha256: latest.manifestSha256,
            downloadUrl: `/api/artifacts/${latest.artifactId}/${latest.version}/download`,
            desktopVersion: artifactDesktopVersion,
          }
        : null,
      signingPublicKey, // 当前验签公钥 PEM——客户端合并信任集（keyId 识别，轮换无需发版）
      presets: visibleRows.map((r) => ({
        presetId: r.presetId,
        version: r.version,
        status: 'published',
        blockId: `preset:${r.presetId}@${r.version}`,
        patch: r.patchYaml,
        bundle: {
          url: `/api/presets/${r.presetId}/versions/${r.version}/download`,
          sha256: r.sha256,
          format: 'tar',
        },
      })),
      copies: copyRows.map((c) => ({
        copyId: c.copyId,
        displayName: c.displayName,
        sha256: c.sha256,
        version: c.version,
        blockId: `preset:${c.copyId}@${c.version}`,
        patch: c.patch,
        bundle: {
          url: `/api/copies/${c.copyId}/download`,
          sha256: c.sha256,
          format: 'tar',
        },
      })),
      kb, // KB 授权装配（权益清单协议）：credentialRef + toolPatch.vaults（含 canWrite，可空）
    };
  });
}
