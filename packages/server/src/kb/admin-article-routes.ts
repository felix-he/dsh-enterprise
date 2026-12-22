/**
 * @file KB 按篇写 admin 路由
 * @desc requireAdmin：docs/assets 写删、快照列表与恢复；不写 kb_audit_events。
 * @author felix-he
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { Static, Type } from '@sinclair/typebox';
import { listSnapshots } from './content-snapshot.js';
import {
  ArticleConflictError,
  ArticleSyncError,
  GovernanceAuditError,
  deleteAsset,
  deleteDocument,
  KbPathError,
  putAsset,
  putDocument,
  restoreSnapshot,
} from './article-write.js';
import { requireAdmin } from '../auth/guard.js';
import { VAULT_ID_RE } from './store.js';

const putDocBody = Type.Object({
  content: Type.String(),
});

const restoreBody = Type.Object({
  path: Type.Optional(Type.String({ minLength: 1, maxLength: 512 })),
});

function wildPath(req: FastifyRequest): string {
  const star = (req.params as { [key: string]: string | undefined })['*'] ?? '';
  return decodeURIComponent(star);
}

function mapArticleError(err: unknown, reply: FastifyReply): boolean {
  if (err instanceof KbPathError) {
    void reply.code(400).send({ error: 'invalid_path' });
    return true;
  }
  if (err instanceof ArticleConflictError) {
    void reply.code(409).send({ error: err.code });
    return true;
  }
  if (err instanceof ArticleSyncError) {
    void reply.code(503).send({ error: err.code });
    return true;
  }
  if (err instanceof GovernanceAuditError) {
    void reply.code(503).send({ error: err.code });
    return true;
  }
  if (err instanceof Error) {
    const map: Record<string, number> = {
      vault_not_registered: 404,
      vault_not_loaded: 400,
      not_found: 404,
      not_a_file: 400,
      target_read_failed: 503,
      snapshot_not_found: 404,
      asset_too_large: 413,
    };
    const code = map[err.message];
    if (code) {
      void reply.code(code).send({ error: err.message });
      return true;
    }
  }
  return false;
}

/**
 * 注册按篇写路由
 * @param app Fastify 实例
 */
export async function kbAdminArticleRoutes(app: FastifyInstance): Promise<void> {
  app.addContentTypeParser(
    'application/octet-stream',
    { parseAs: 'buffer' },
    (_req, body, done) => {
      done(null, body);
    },
  );
  app.put<{ Body: Static<typeof putDocBody> }>(
    '/api/kb/admin/vaults/:vaultId/docs/*',
    { preHandler: requireAdmin, schema: { body: putDocBody } },
    async (req, reply) => {
      const { vaultId } = req.params as { vaultId: string };
      if (!VAULT_ID_RE.test(vaultId)) return reply.code(400).send({ error: 'invalid_vault_id' });
      const relPath = wildPath(req);
      const expectSha = req.headers['x-kb-content-sha256'];
      const expectSha256 =
        typeof expectSha === 'string' && expectSha.length > 0 ? expectSha : undefined;
      try {
        const result = await putDocument(
          vaultId,
          relPath,
          req.body.content,
          req.account!.id,
          expectSha256,
        );
        return result;
      } catch (err) {
        if (mapArticleError(err, reply)) return;
        throw err;
      }
    },
  );

  app.delete(
    '/api/kb/admin/vaults/:vaultId/docs/*',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const { vaultId } = req.params as { vaultId: string };
      if (!VAULT_ID_RE.test(vaultId)) return reply.code(400).send({ error: 'invalid_vault_id' });
      const relPath = wildPath(req);
      try {
        await deleteDocument(vaultId, relPath, req.account!.id);
        return { path: relPath, deleted: true };
      } catch (err) {
        if (mapArticleError(err, reply)) return;
        throw err;
      }
    },
  );

  app.put(
    '/api/kb/admin/vaults/:vaultId/assets/*',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const { vaultId } = req.params as { vaultId: string };
      if (!VAULT_ID_RE.test(vaultId)) return reply.code(400).send({ error: 'invalid_vault_id' });
      const relPath = wildPath(req);
      const raw = req.body;
      let data: Buffer;
      if (Buffer.isBuffer(raw)) data = raw;
      else if (typeof raw === 'string') data = Buffer.from(raw, 'binary');
      else return reply.code(400).send({ error: 'invalid_body' });
      try {
        return await putAsset(vaultId, relPath, data, req.account!.id);
      } catch (err) {
        if (mapArticleError(err, reply)) return;
        throw err;
      }
    },
  );

  app.delete(
    '/api/kb/admin/vaults/:vaultId/assets/*',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const { vaultId } = req.params as { vaultId: string };
      if (!VAULT_ID_RE.test(vaultId)) return reply.code(400).send({ error: 'invalid_vault_id' });
      const relPath = wildPath(req);
      try {
        await deleteAsset(vaultId, relPath, req.account!.id);
        return { path: relPath, deleted: true };
      } catch (err) {
        if (mapArticleError(err, reply)) return;
        throw err;
      }
    },
  );

  app.get(
    '/api/kb/admin/vaults/:vaultId/snapshots',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const { vaultId } = req.params as { vaultId: string };
      const path = (req.query as { path?: string }).path;
      if (!VAULT_ID_RE.test(vaultId)) return reply.code(400).send({ error: 'invalid_vault_id' });
      if (!path) return reply.code(400).send({ error: 'path_required' });
      try {
        const items = await listSnapshots(vaultId, path);
        return {
          vaultId,
          path,
          snapshots: items.map((s) => ({
            id: s.id,
            reason: s.reason,
            contentSha256: s.contentSha256,
            contentBytes: s.contentBytes,
            createdAt: s.createdAt.toISOString(),
          })),
        };
      } catch (err) {
        if (mapArticleError(err, reply)) return;
        throw err;
      }
    },
  );

  app.post<{ Body: Static<typeof restoreBody> }>(
    '/api/kb/admin/vaults/:vaultId/snapshots/:snapshotId/restore',
    { preHandler: requireAdmin, schema: { body: restoreBody } },
    async (req, reply) => {
      const { vaultId, snapshotId } = req.params as { vaultId: string; snapshotId: string };
      if (!VAULT_ID_RE.test(vaultId)) return reply.code(400).send({ error: 'invalid_vault_id' });
      try {
        const result = await restoreSnapshot(vaultId, snapshotId, req.account!.id, req.body.path);
        return result;
      } catch (err) {
        if (mapArticleError(err, reply)) return;
        throw err;
      }
    },
  );
}
