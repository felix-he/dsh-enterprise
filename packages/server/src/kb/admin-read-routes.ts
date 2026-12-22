/**
 * @file KB 治理端只读消费（不落 kb_audit_events）
 * @desc requireAdmin：镜像 KCT tree/docs/assets/resolve/search；不写 kb_audit_events。
 * @author felix-he
 */
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import { Static, Type } from '@sinclair/typebox';
import { findBacklinks } from '@dsh-enterprise/shared/kb/backlinks';
import { requireAdmin } from '../auth/guard.js';
import { extractTitle, listVaultFiles, resolveRef, splitFrontmatter } from './scanner.js';
import { kbIndexes } from './search-index.js';
import { assetMaxBytes, KbPathError, mimeForPath, resolveVaultPath, VAULT_ID_RE } from './store.js';

const searchQuery = Type.Object({
  q: Type.String({ minLength: 1, maxLength: 256 }),
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 50, default: 10 })),
});

const backlinksQuery = Type.Object({
  path: Type.String({ minLength: 1, maxLength: 512 }),
});

function wildPath(params: { [key: string]: string | undefined }): string {
  const star = params['*'] ?? '';
  return decodeURIComponent(star);
}

/**
 * 注册治理端只读路由
 * @param app Fastify 实例
 */
export async function kbAdminReadRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    '/api/kb/admin/vaults/:vaultId/tree',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const { vaultId } = req.params as { vaultId: string };
      if (!VAULT_ID_RE.test(vaultId)) return reply.code(400).send({ error: 'invalid_vault_id' });
      const tree = kbIndexes.getTree(vaultId);
      if (tree === null) return reply.code(404).send({ error: 'vault_not_registered' });
      return { vaultId, tree };
    },
  );

  app.get(
    '/api/kb/admin/vaults/:vaultId/docs/*',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const { vaultId } = req.params as { vaultId: string };
      const relPath = wildPath(req.params as { [key: string]: string | undefined });
      if (!VAULT_ID_RE.test(vaultId)) return reply.code(400).send({ error: 'invalid_vault_id' });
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
      const buf = await readFile(abs).catch((err: NodeJS.ErrnoException) => {
        if (err.code === 'ENOENT') return null;
        throw err;
      });
      if (buf === null) return reply.code(404).send({ error: 'not_found' });
      const sha256 = createHash('sha256').update(buf).digest('hex');
      const raw = buf.toString('utf8');
      const { frontmatter, content } = splitFrontmatter(raw);
      const title = extractTitle(relPath, content);
      return { vaultId, path: relPath, title, frontmatter, content, sha256, bytes: buf.length };
    },
  );

  app.get(
    '/api/kb/admin/vaults/:vaultId/assets/*',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const { vaultId } = req.params as { vaultId: string };
      const relPath = wildPath(req.params as { [key: string]: string | undefined });
      if (!VAULT_ID_RE.test(vaultId)) return reply.code(400).send({ error: 'invalid_vault_id' });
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
      return reply.type(mimeForPath(relPath)).send(buf);
    },
  );

  app.get(
    '/api/kb/admin/vaults/:vaultId/resolve',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const { vaultId } = req.params as { vaultId: string };
      const rawRef = (req.query as { ref?: unknown }).ref;
      if (!VAULT_ID_RE.test(vaultId)) return reply.code(400).send({ error: 'invalid_vault_id' });
      if (typeof rawRef !== 'string' || rawRef.length === 0) {
        return reply.code(400).send({ error: 'invalid_ref' });
      }
      try {
        resolveVaultPath(vaultId, rawRef);
      } catch (err) {
        if (err instanceof KbPathError) return reply.code(400).send({ error: 'invalid_ref' });
        throw err;
      }
      if (kbIndexes.getTree(vaultId) === null) {
        return reply.code(404).send({ error: 'vault_not_registered' });
      }
      const files = await listVaultFiles(vaultId).catch((err: NodeJS.ErrnoException) => {
        if (err.code === 'ENOENT') return null;
        throw err;
      });
      const hit = files === null ? null : resolveRef(files, rawRef);
      if (hit === null) return reply.code(404).send({ error: 'not_found' });
      return { path: hit.path, kind: hit.kind };
    },
  );

  app.get<{ Querystring: Static<typeof searchQuery> }>(
    '/api/kb/admin/vaults/:vaultId/search',
    { preHandler: requireAdmin, schema: { querystring: searchQuery } },
    async (req, reply) => {
      const { vaultId } = req.params as { vaultId: string };
      const { q } = req.query;
      const limit = req.query.limit ?? 10;
      if (!VAULT_ID_RE.test(vaultId)) return reply.code(400).send({ error: 'invalid_vault_id' });
      if (kbIndexes.getTree(vaultId) === null) {
        return reply.code(404).send({ error: 'vault_not_registered' });
      }
      const results = kbIndexes.search(vaultId, q, limit);
      return { vaultId, query: q, results };
    },
  );

  app.get<{ Querystring: Static<typeof backlinksQuery> }>(
    '/api/kb/admin/vaults/:vaultId/backlinks',
    { preHandler: requireAdmin, schema: { querystring: backlinksQuery } },
    async (req, reply) => {
      const { vaultId } = req.params as { vaultId: string };
      const { path: targetPath } = req.query;
      if (!VAULT_ID_RE.test(vaultId)) return reply.code(400).send({ error: 'invalid_vault_id' });
      const tree = kbIndexes.getTree(vaultId);
      if (tree === null) return reply.code(404).send({ error: 'vault_not_registered' });
      if (!targetPath.toLowerCase().endsWith('.md')) {
        return reply.code(400).send({ error: 'invalid_path' });
      }
      try {
        resolveVaultPath(vaultId, targetPath);
      } catch (err) {
        if (err instanceof KbPathError) return reply.code(400).send({ error: 'invalid_path' });
        throw err;
      }
      const docs = kbIndexes.listDocs(vaultId);
      const links = findBacklinks(
        docs.map((d) => ({
          path: d.path,
          content: [d.frontmatter, d.content].filter(Boolean).join('\n'),
        })),
        tree,
        targetPath,
      );
      return { vaultId, path: targetPath, links };
    },
  );
}
