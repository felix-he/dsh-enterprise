/**
 * @file KB 管理路由
 * @desc admin 路由集（全部 requireAdmin）：vault 上传装载/注册/列表/刷新/注销、grants 全量替换与查询、
 *   KCT 凭据查询与作废、访问审计分页；按篇写见 admin-article-routes（落治理审计，不落 kb_audit_events）。
 * @author felix-he
 */
import { rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { Static, Type } from '@sinclair/typebox';
import { count, desc, eq, inArray } from 'drizzle-orm';
import { uuidv7 } from '@dsh-enterprise/shared';
import { db } from '../db/index.js';
import { accounts, kbCredentials, kbGrants } from '../db/schema.js';
import { requireAdmin } from '../auth/guard.js';
import { revokeKctById } from './credentials.js';
import { queryAudit, type KbAuditAction } from './audit.js';
import { copyVault, type LoadResult, VAULT_ALREADY_EXISTS } from './loader.js';
import { assertVaultAbsentForBootstrap } from './vault-bootstrap.js';
import { extractZipPackage, PACKAGE_MAX_ENTRIES, resolveVaultRoot } from './package-ingest.js';
import {
  getVault,
  listVaults,
  refreshVault,
  registerVault,
  unregisterVault,
  type VaultStats,
} from './service.js';
import { packageMaxBytes, VAULT_ID_RE, vaultDir, vaultRoot } from './store.js';

const registerBody = Type.Object({
  // vaultId 业务键（对齐 presetId 的长度与字符纪律）
  vaultId: Type.String({ pattern: '^[a-z0-9][a-z0-9-_]{0,63}$' }),
  displayName: Type.String({ minLength: 1, maxLength: 128 }),
});

// uuid 通用形态（v4/v7）；ajv-formats 未装配，用 pattern 表达同语义
const UUID_RE = '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
const putGrantEntry = Type.Object({
  accountId: Type.String({ pattern: UUID_RE }),
  canWrite: Type.Boolean({ default: false }),
});
const putGrantsBody = Type.Object({
  grants: Type.Array(putGrantEntry, { maxItems: 1000 }),
});

// action 枚举值域（pgEnum kb_audit_action）；schema 只声明 String，枚举手写校验
const AUDIT_ACTIONS = new Set<string>(['list', 'read', 'search', 'asset', 'denied']);

const auditQuery = Type.Object({
  accountId: Type.Optional(Type.String()),
  vaultId: Type.Optional(Type.String()),
  action: Type.Optional(Type.String()),
  from: Type.Optional(Type.String()),
  to: Type.Optional(Type.String()),
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 200, default: 50 })),
  offset: Type.Optional(Type.Integer({ minimum: 0, default: 0 })),
});

// KCT 凭据查询过滤：accountId 为 uuid 形态（业务上不校验存在性——已删账号的凭据仍要列出）
const credentialsQuery = Type.Object({
  accountId: Type.Optional(Type.String({ pattern: UUID_RE })),
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 200, default: 50 })),
  offset: Type.Optional(Type.Integer({ minimum: 0, default: 0 })),
});

/**
 * 统计响应组装（日期 toISOString；indexedAt null = 已注册未装载）
 * @param s vault 统计行
 */
function statsPayload(s: VaultStats) {
  return {
    vaultId: s.vaultId,
    displayName: s.displayName,
    docCount: s.docCount,
    assetCount: s.assetCount,
    indexedAt: s.indexedAt?.toISOString() ?? null,
  };
}

/**
 * KB 管理域路由注册
 * @param app Fastify 实例
 */
export async function kbAdminRoutes(app: FastifyInstance): Promise<void> {
  // 注册（+ 首次装载索引）：目录必须已由 kb-load 就位（通道分工：装载脚本只做过滤复制）
  // 已注册 = 幂等（更新 displayName + 触发重装载）
  app.post<{ Body: Static<typeof registerBody> }>(
    '/api/kb/admin/vaults',
    { preHandler: requireAdmin, schema: { body: registerBody } },
    async (req, reply) => {
      const { vaultId, displayName } = req.body;
      const st = await stat(vaultDir(vaultId)).catch(() => null);
      if (!st || !st.isDirectory()) return reply.code(400).send({ error: 'vault_not_loaded' });
      const stats = await registerVault(vaultId, displayName);
      return statsPayload(stats);
    },
  );

  // 上传装载一步到位（multipart）：仅新库；已有库 409。zip 安全体检 → 过滤复制 → 注册装载。
  // 管理操作非内容访问不落审计；上传内容 = vault 数据经 server 面，无凭据语义（边界纪律）
  app.post('/api/kb/admin/vaults/upload', { preHandler: requireAdmin }, async (req, reply) => {
    const parts = req.parts();
    let vaultId = '';
    let displayName = '';
    let pkg: Buffer | null = null;
    for await (const part of parts) {
      if (part.type === 'file') {
        if (part.fieldname !== 'package')
          return reply.code(400).send({ error: 'unexpected_field' });
        pkg = Buffer.from(await part.toBuffer());
      } else if (part.fieldname === 'vaultId') {
        vaultId = String(part.value);
      } else if (part.fieldname === 'displayName') {
        displayName = String(part.value);
      } else {
        return reply.code(400).send({ error: 'unexpected_field' });
      }
    }
    if (!VAULT_ID_RE.test(vaultId)) return reply.code(400).send({ error: 'invalid_vault_id' });
    if (displayName.length < 1 || displayName.length > 128) {
      return reply.code(400).send({ error: 'invalid_display_name' });
    }
    if (!pkg) return reply.code(400).send({ error: 'package_required' });
    if (pkg.length > packageMaxBytes()) return reply.code(413).send({ error: 'package_too_large' });

    try {
      await assertVaultAbsentForBootstrap(vaultId);
    } catch (err) {
      if (err instanceof Error && err.message === VAULT_ALREADY_EXISTS) {
        return reply.code(409).send({ error: VAULT_ALREADY_EXISTS });
      }
      throw err;
    }

    // 解包到隐藏临时目录（'.' 前缀，vault 扫描天然跳过）；finally 强制清理不留残留
    const tempDir = join(vaultRoot(), `.upload-${vaultId}-${process.pid}`);
    try {
      await extractZipPackage(pkg, tempDir, {
        maxBytes: packageMaxBytes(),
        maxEntries: PACKAGE_MAX_ENTRIES,
      });
      // 单层包裹下钻（Windows 右键压缩文件夹默认形态）：根层恰一目录 → 以该目录为源
      const sourceDir = await resolveVaultRoot(tempDir);
      let load: LoadResult;
      try {
        load = await copyVault(sourceDir, vaultId);
      } catch (err) {
        // 无 .md → 400（copyVault 已清理 staging，不留半装载状态）
        if (err instanceof Error && /no markdown files/i.test(err.message)) {
          return reply.code(400).send({ error: 'no_markdown_files' });
        }
        if (err instanceof Error && err.message === VAULT_ALREADY_EXISTS) {
          return reply.code(409).send({ error: VAULT_ALREADY_EXISTS });
        }
        throw err;
      }
      const stats = await registerVault(vaultId, displayName);
      return { ...statsPayload(stats), excluded: load.excluded };
    } catch (err) {
      if (err instanceof Error) {
        if (err.message === 'invalid_entry')
          return reply.code(400).send({ error: 'invalid_entry' });
        if (err.message === 'package_too_large' || err.message === 'too_many_entries') {
          return reply.code(413).send({ error: err.message });
        }
      }
      throw err;
    } finally {
      await rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  app.get('/api/kb/admin/vaults', { preHandler: requireAdmin }, async () => {
    const stats = await listVaults();
    return {
      vaults: stats.map((s) => ({
        ...statsPayload(s),
        createdAt: s.createdAt.toISOString(),
        updatedAt: s.updatedAt.toISOString(),
      })),
    };
  });

  // 刷新（重扫重建索引 + 回写统计）：未注册 → 404；目录缺失 → 400
  app.post(
    '/api/kb/admin/vaults/:vaultId/refresh',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const { vaultId } = req.params as { vaultId: string };
      let stats: VaultStats;
      try {
        stats = await refreshVault(vaultId);
      } catch (err) {
        if (err instanceof Error && err.message === 'vault_not_registered') {
          return reply.code(404).send({ error: 'vault_not_registered' });
        }
        if (err instanceof Error && err.message === 'vault_not_loaded') {
          return reply.code(400).send({ error: 'vault_not_loaded' });
        }
        throw err;
      }
      return statsPayload(stats);
    },
  );

  // 注销：清 grants → 删注册行（事务）→ 卸载内存索引 → 移除物理目录；
  // 目录移除失败不回滚 DB，warning 呈现请手动清理；未注册 → 404
  app.delete('/api/kb/admin/vaults/:vaultId', { preHandler: requireAdmin }, async (req, reply) => {
    const { vaultId } = req.params as { vaultId: string };
    let result: { warning?: string };
    try {
      result = await unregisterVault(vaultId);
    } catch (err) {
      if (err instanceof Error && err.message === 'vault_not_registered') {
        return reply.code(404).send({ error: 'vault_not_registered' });
      }
      throw err;
    }
    return { vaultId, removed: true, ...(result.warning ? { warning: result.warning } : {}) };
  });

  // 当前授权查询（join accounts 取 username/displayName）
  app.get(
    '/api/kb/admin/vaults/:vaultId/grants',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const { vaultId } = req.params as { vaultId: string };
      const vault = await getVault(vaultId);
      if (!vault) return reply.code(404).send({ error: 'vault_not_registered' });
      const rows = await db
        .select({
          accountId: kbGrants.accountId,
          username: accounts.username,
          displayName: accounts.displayName,
          canWrite: kbGrants.canWrite,
          grantedBy: kbGrants.grantedBy,
          createdAt: kbGrants.createdAt,
        })
        .from(kbGrants)
        .innerJoin(accounts, eq(kbGrants.accountId, accounts.id))
        .where(eq(kbGrants.vaultId, vaultId));
      return {
        grants: rows.map((r) => ({
          accountId: r.accountId,
          username: r.username,
          displayName: r.displayName,
          canWrite: r.canWrite,
          grantedBy: r.grantedBy,
          createdAt: r.createdAt.toISOString(),
        })),
      };
    },
  );

  // 全量替换（幂等）：grants 即替换后集合；事务内 delete + 重插（grantedBy = 操作管理员）
  app.put<{ Body: Static<typeof putGrantsBody> }>(
    '/api/kb/admin/vaults/:vaultId/grants',
    { preHandler: requireAdmin, schema: { body: putGrantsBody } },
    async (req, reply) => {
      const { vaultId } = req.params as { vaultId: string };
      // 输入去重（accountId 末条胜出）；行存在即至少有可读，canWrite 表示可投稿
      const byAccount = new Map<string, boolean>();
      for (const g of req.body.grants) {
        byAccount.set(g.accountId, g.canWrite);
      }
      const grants = [...byAccount.entries()].map(([accountId, canWrite]) => ({
        accountId,
        canWrite,
      }));
      const vault = await getVault(vaultId);
      if (!vault) return reply.code(404).send({ error: 'vault_not_registered' });
      const accountIds = grants.map((g) => g.accountId);
      const known =
        accountIds.length === 0
          ? []
          : await db
              .select({ id: accounts.id })
              .from(accounts)
              .where(inArray(accounts.id, accountIds));
      const knownSet = new Set(known.map((k) => k.id));
      const missing = accountIds.filter((id) => !knownSet.has(id));
      if (missing.length > 0) return reply.code(400).send({ error: 'unknown_accounts', missing });
      const now = new Date();
      await db.transaction(async (tx) => {
        await tx.delete(kbGrants).where(eq(kbGrants.vaultId, vaultId));
        if (grants.length > 0) {
          await tx.insert(kbGrants).values(
            grants.map(({ accountId, canWrite }) => ({
              id: uuidv7(),
              vaultId,
              accountId,
              canWrite,
              grantedBy: req.account!.id,
              createdAt: now,
              updatedAt: now,
            })),
          );
        }
      });
      return {
        vaultId,
        grants: grants.map((g) => ({ accountId: g.accountId, canWrite: g.canWrite })),
      };
    },
  );

  // KCT 活跃凭据查询：status 派生（active = 未过期未撤销 / expired / revoked）；
  // left join accounts（账号可能已删 → username null）；
  // 纪律（凭据纪律）：响应任何字段不含 token_hash / 明文 token——select 显式列字段
  app.get<{ Querystring: Static<typeof credentialsQuery> }>(
    '/api/kb/admin/credentials',
    { preHandler: requireAdmin, schema: { querystring: credentialsQuery } },
    async (req) => {
      const q = req.query;
      const where =
        q.accountId !== undefined ? eq(kbCredentials.accountId, q.accountId) : undefined;
      const rows = await db
        .select({
          id: kbCredentials.id,
          accountId: kbCredentials.accountId,
          username: accounts.username,
          vaultSnapshot: kbCredentials.vaultSnapshot,
          createdAt: kbCredentials.createdAt,
          expiresAt: kbCredentials.expiresAt,
          revokedAt: kbCredentials.revokedAt,
        })
        .from(kbCredentials)
        .leftJoin(accounts, eq(kbCredentials.accountId, accounts.id))
        .where(where)
        .orderBy(desc(kbCredentials.createdAt))
        .limit(q.limit ?? 50)
        .offset(q.offset ?? 0);
      const totalRows = await db.select({ total: count() }).from(kbCredentials).where(where);
      const now = Date.now();
      return {
        total: totalRows[0]?.total ?? 0,
        credentials: rows.map((r) => ({
          id: r.id,
          accountId: r.accountId,
          username: r.username,
          vaults: r.vaultSnapshot, // 铸造时点快照原样
          createdAt: r.createdAt.toISOString(),
          expiresAt: r.expiresAt.toISOString(),
          revokedAt: r.revokedAt?.toISOString() ?? null,
          status: r.revokedAt ? 'revoked' : r.expiresAt.getTime() <= now ? 'expired' : 'active',
        })),
      };
    },
  );

  // 凭据作废（治理闭环：设备丢失/凭据泄露由管理员即时切断，消费端下一请求即 401）；
  // 幂等语义：已作废再 DELETE → 200；不存在 → 404；管理操作不落 KB 审计；
  // 纪律：不涉及明文 token（按 id 作废），无凭据泄漏面
  app.delete('/api/kb/admin/credentials/:id', { preHandler: requireAdmin }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!new RegExp(UUID_RE).test(id)) return reply.code(400).send({ error: 'invalid_id' });
    const result = await revokeKctById(id);
    if (result === 'missing') return reply.code(404).send({ error: 'not_found' });
    return { id, revoked: true };
  });

  // 审计分页查询：action 枚举与 from/to 时间手写校验（pgEnum 值域 / Date 有效性）
  // 响应每项含 username（queryAudit left join accounts，账号已删 → null）
  app.get<{ Querystring: Static<typeof auditQuery> }>(
    '/api/kb/admin/audit',
    { preHandler: requireAdmin, schema: { querystring: auditQuery } },
    async (req, reply) => {
      const q = req.query;
      let action: KbAuditAction | undefined;
      if (q.action !== undefined) {
        if (!AUDIT_ACTIONS.has(q.action)) return reply.code(400).send({ error: 'invalid_action' });
        action = q.action as KbAuditAction;
      }
      let from: Date | undefined;
      if (q.from !== undefined) {
        const d = new Date(q.from);
        if (Number.isNaN(d.getTime())) return reply.code(400).send({ error: 'invalid_date' });
        from = d;
      }
      let to: Date | undefined;
      if (q.to !== undefined) {
        const d = new Date(q.to);
        if (Number.isNaN(d.getTime())) return reply.code(400).send({ error: 'invalid_date' });
        to = d;
      }
      const { rows, total } = await queryAudit(
        { accountId: q.accountId, vaultId: q.vaultId, action, from, to },
        q.limit ?? 50,
        q.offset ?? 0,
      );
      return { events: rows.map((r) => ({ ...r, occurredAt: r.occurredAt.toISOString() })), total };
    },
  );
}
