/**
 * @file KB 用户面路由
 * @desc API 契约：POST /api/kb/credentials（Bearer EST 铸造 KCT）+ 六个 KCT 消费端点。
 *   fail closed 纪律（先审计后下发）：内容/结果的下发以审计行落库成功为前置——
 *   调用方先完成内容计算，审计写失败 → 503 audit_unavailable，响应绝不携带任何 KB 内容。
 * @author felix-he
 */
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import { Static, Type } from '@sinclair/typebox';
import { requireUser } from '../auth/guard.js';
import { mintKct } from './credentials.js';
import { auditGuarded, denyVault, isAllowed, requireKct, sessionIdOf } from './kct-route-guard.js';
import { listVaults } from './service.js';
import { extractTitle, listVaultFiles, resolveRef, splitFrontmatter } from './scanner.js';
import { kbIndexes } from './search-index.js';
import { assetMaxBytes, KbPathError, mimeForPath, resolveVaultPath, VAULT_ID_RE } from './store.js';

const searchQuery = Type.Object({
  q: Type.String({ minLength: 1, maxLength: 256 }),
  // 默认 10：fastify AJV useDefaults 生效时由 schema 注入，否则由 handler 兜底
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 50, default: 10 })),
});

/**
 * KB 用户面路由注册
 * @param app Fastify 实例
 */
export async function kbRoutes(app: FastifyInstance): Promise<void> {
  // KCT 铸造（Bearer EST）：明文 token 仅此一次返回；
  // 不打日志、不落审计（鉴权操作非内容访问，且明文禁入任何记录——凭据纪律）
  app.post('/api/kb/credentials', { preHandler: requireUser }, async (req) => {
    const minted = await mintKct(req.account!.id);
    return {
      token: minted.token,
      expiresAt: minted.expiresAt.toISOString(),
      vaults: minted.vaults,
    };
  });

  // vault 列表：可见集合 = 当前授权集（resolveKct 实时装配，授权变更即时反映）；
  // docCount 实时取 kb_vaults 当前值（无则 0）
  app.get('/api/kb/vaults', { preHandler: requireKct }, async (req, reply) => {
    const kct = req.kct!;
    const stats = await listVaults();
    const docCountByVault = new Map(stats.map((s) => [s.vaultId, s.docCount]));
    // 注册兜底（vault 列表契约）：授权集内 vaultId 已注销注册（kb_vaults 无行）则不列——
    // 列出会让消费端拿到指向 tree/docs 404 的死条目；可见集合 = 当前授权 ∩ 已注册
    const vaults = kct.vaults
      .filter((v) => docCountByVault.has(v.vaultId))
      .map((v) => ({
        vaultId: v.vaultId,
        displayName: v.displayName,
        docCount: docCountByVault.get(v.vaultId) ?? 0,
        canWrite: v.canWrite,
      }));
    const ok = await auditGuarded(reply, {
      accountId: kct.accountId,
      kctId: kct.kctId,
      action: 'list',
      sessionId: sessionIdOf(req),
    });
    if (!ok) return;
    return { vaults };
  });

  // 文件树（仅 md 与含 md 目录）：索引未建 → 404（不落审计——未触及内容）
  app.get('/api/kb/vaults/:vaultId/tree', { preHandler: requireKct }, async (req, reply) => {
    const kct = req.kct!;
    const { vaultId } = req.params as { vaultId: string };
    if (!VAULT_ID_RE.test(vaultId)) return reply.code(400).send({ error: 'invalid_vault_id' });
    if (!isAllowed(kct, vaultId)) return denyVault(req, reply, vaultId, null);
    const tree = kbIndexes.getTree(vaultId);
    if (tree === null) return reply.code(404).send({ error: 'vault_not_registered' });
    const ok = await auditGuarded(reply, {
      accountId: kct.accountId,
      kctId: kct.kctId,
      vaultId,
      action: 'list',
      sessionId: sessionIdOf(req),
    });
    if (!ok) return;
    return { vaultId, tree };
  });

  // 文档读取：仅 .md；sha256/bytes 为整文件指纹（只读消费 API 的溯源契约）
  app.get('/api/kb/vaults/:vaultId/docs/*', { preHandler: requireKct }, async (req, reply) => {
    const kct = req.kct!;
    const { vaultId } = req.params as { vaultId: string };
    // wildcard 段 = vault 内相对路径（URL 解码后校验，%2e%2e 等编码变体统一落入同一规则）
    const relPath = (req.params as { [key: string]: string | undefined })['*'] ?? '';
    if (!VAULT_ID_RE.test(vaultId)) return reply.code(400).send({ error: 'invalid_vault_id' });
    if (!isAllowed(kct, vaultId)) return denyVault(req, reply, vaultId, relPath);
    // 路径安全先于 .md 判定：穿越/非法字符路径（含编码变体）统一 invalid_path，
    // 不让扩展名策略先于路径合法性泄漏
    let abs: string;
    try {
      abs = resolveVaultPath(vaultId, relPath);
    } catch (err) {
      if (err instanceof KbPathError) return reply.code(400).send({ error: 'invalid_path' });
      throw err;
    }
    if (!relPath.toLowerCase().endsWith('.md')) {
      return reply.code(400).send({ error: 'not_a_document' });
    }
    // 路径合法但文件不存在 → 404（不落审计——未触及内容）
    const buf = await readFile(abs).catch((err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return null;
      throw err;
    });
    if (buf === null) return reply.code(404).send({ error: 'not_found' });
    const sha256 = createHash('sha256').update(buf).digest('hex');
    const raw = buf.toString('utf8');
    const { frontmatter, content } = splitFrontmatter(raw);
    const title = extractTitle(relPath, content);
    // fail closed：读文件 + 算指纹在前，read 审计落库成功才下发正文
    const ok = await auditGuarded(reply, {
      accountId: kct.accountId,
      kctId: kct.kctId,
      vaultId,
      action: 'read',
      targetPath: relPath,
      targetSha256: sha256,
      targetBytes: buf.length,
      sessionId: sessionIdOf(req),
    });
    if (!ok) return;
    return { vaultId, path: relPath, title, frontmatter, content, sha256, bytes: buf.length };
  });

  // 关键词检索：索引未建 → 404（同 tree 以 getTree 判存在）；审计 query 列落检索词（用户输入元数据）
  app.get<{ Querystring: Static<typeof searchQuery> }>(
    '/api/kb/vaults/:vaultId/search',
    { preHandler: requireKct, schema: { querystring: searchQuery } },
    async (req, reply) => {
      const kct = req.kct!;
      const { vaultId } = req.params as { vaultId: string };
      const { q } = req.query;
      const limit = req.query.limit ?? 10;
      if (!VAULT_ID_RE.test(vaultId)) return reply.code(400).send({ error: 'invalid_vault_id' });
      if (!isAllowed(kct, vaultId)) return denyVault(req, reply, vaultId, null);
      if (kbIndexes.getTree(vaultId) === null)
        return reply.code(404).send({ error: 'vault_not_registered' });
      // fail closed：先完成检索计算，search 审计落库成功才下发结果
      const results = kbIndexes.search(vaultId, q, limit);
      const ok = await auditGuarded(reply, {
        accountId: kct.accountId,
        kctId: kct.kctId,
        vaultId,
        action: 'search',
        query: q,
        sessionId: sessionIdOf(req),
      });
      if (!ok) return;
      return { vaultId, query: q, results };
    },
  );

  // 附件二进制：大小超限 → 413（不落审计——内容未下发）；Content-Type 按扩展名 MIME 表
  app.get('/api/kb/vaults/:vaultId/assets/*', { preHandler: requireKct }, async (req, reply) => {
    const kct = req.kct!;
    const { vaultId } = req.params as { vaultId: string };
    const relPath = (req.params as { [key: string]: string | undefined })['*'] ?? '';
    if (!VAULT_ID_RE.test(vaultId)) return reply.code(400).send({ error: 'invalid_vault_id' });
    if (!isAllowed(kct, vaultId)) return denyVault(req, reply, vaultId, relPath);
    let abs: string;
    try {
      abs = resolveVaultPath(vaultId, relPath);
    } catch (err) {
      if (err instanceof KbPathError) return reply.code(400).send({ error: 'invalid_path' });
      throw err;
    }
    const st = await stat(abs).catch((err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return null;
      throw err;
    });
    if (st === null) return reply.code(404).send({ error: 'not_found' });
    if (st.size > assetMaxBytes()) return reply.code(413).send({ error: 'asset_too_large' });
    const buf = await readFile(abs);
    const sha256 = createHash('sha256').update(buf).digest('hex');
    // fail closed：读文件 + 算指纹在前，asset 审计落库成功才下发字节流
    const ok = await auditGuarded(reply, {
      accountId: kct.accountId,
      kctId: kct.kctId,
      vaultId,
      action: 'asset',
      targetPath: relPath,
      targetSha256: sha256,
      targetBytes: buf.length,
      sessionId: sessionIdOf(req),
    });
    if (!ok) return;
    return reply.type(mimeForPath(relPath)).send(buf);
  });

  // 引用解析（wikilink 与附件引用解析契约）：ref 在全量文件清单（md + 附件）内三级解析 → { path, kind }；
  // 匹配一律原样（不补扩展名）；不下发内容，审计对齐 tree 现状（list 动作、无单值目标、fail closed）
  app.get('/api/kb/vaults/:vaultId/resolve', { preHandler: requireKct }, async (req, reply) => {
    const kct = req.kct!;
    const { vaultId } = req.params as { vaultId: string };
    const rawRef = (req.query as { ref?: unknown }).ref;
    if (!VAULT_ID_RE.test(vaultId)) return reply.code(400).send({ error: 'invalid_vault_id' });
    if (!isAllowed(kct, vaultId)) {
      return denyVault(req, reply, vaultId, typeof rawRef === 'string' ? rawRef : null);
    }
    // ref 形态校验复用 docs/assets 的路径安全单点规则（缺失/空/穿越段/绝对路径/反斜杠/NUL →
    // 400 invalid_ref）；URL 编码变体解码后统一落入同一规则，仅取形状校验（含符号链接拒绝）
    if (typeof rawRef !== 'string' || rawRef.length === 0) {
      return reply.code(400).send({ error: 'invalid_ref' });
    }
    try {
      resolveVaultPath(vaultId, rawRef);
    } catch (err) {
      if (err instanceof KbPathError) return reply.code(400).send({ error: 'invalid_ref' });
      throw err;
    }
    // 索引未建 → 404（同 tree/search 以 getTree 判注册；不落审计——未触及内容）
    if (kbIndexes.getTree(vaultId) === null)
      return reply.code(404).send({ error: 'vault_not_registered' });
    // 全量文件清单实时取自目录（排除目录不参与）；已注册但目录缺失 → 同 404 not_found
    const files = await listVaultFiles(vaultId).catch((err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return null;
      throw err;
    });
    const hit = files === null ? null : resolveRef(files, rawRef);
    // 路径合法但无命中 → 404（不落审计——未触及内容）
    if (hit === null) return reply.code(404).send({ error: 'not_found' });
    // fail closed：解析在前，list 审计落库成功才下发结果（对齐 tree）
    const ok = await auditGuarded(reply, {
      accountId: kct.accountId,
      kctId: kct.kctId,
      vaultId,
      action: 'list',
      sessionId: sessionIdOf(req),
    });
    if (!ok) return;
    return { path: hit.path, kind: hit.kind };
  });
}
