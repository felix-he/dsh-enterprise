/**
 * @file admin 投稿审核路由（合入与路径规范化）
 * @desc requireAdmin；审核读路径不写 kb_audit_events。
 * @author felix-he
 */
import type { FastifyInstance, FastifyReply } from 'fastify';
import { Static, Type } from '@sinclair/typebox';
import { requireAdmin } from '../auth/guard.js';
import { ArticleConflictError, GovernanceAuditError, KbPathError } from './article-write.js';
import { kbIndexes } from './search-index.js';
import { VAULT_ID_RE } from './store.js';
import { normalizeReviewTargetPath } from './write-path.js';
import {
  approveSubmission,
  getReviewContext,
  listSubmissionsForAdmin,
  rejectSubmission,
  SubmissionNotFoundError,
  SubmissionNotPendingError,
} from './submission-review.js';

const listQuery = Type.Object({
  status: Type.Optional(
    Type.Union([Type.Literal('pending'), Type.Literal('approved'), Type.Literal('rejected')]),
  ),
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 200, default: 50 })),
  offset: Type.Optional(Type.Integer({ minimum: 0, default: 0 })),
});

const detailQuery = Type.Object({
  targetPath: Type.Optional(Type.String({ maxLength: 512 })),
});

const approveBody = Type.Object({
  targetPath: Type.String({ minLength: 1, maxLength: 512 }),
  content: Type.String({ minLength: 1 }),
  formalSha256: Type.Optional(
    Type.Union([Type.String({ minLength: 64, maxLength: 64 }), Type.Null()]),
  ),
});

function mapReviewError(err: unknown, reply: FastifyReply): boolean {
  if (err instanceof SubmissionNotFoundError) {
    void reply.code(404).send({ error: 'not_found' });
    return true;
  }
  if (err instanceof SubmissionNotPendingError) {
    void reply.code(409).send({ error: 'submission_not_pending' });
    return true;
  }
  if (err instanceof KbPathError) {
    void reply.code(400).send({ error: 'invalid_path' });
    return true;
  }
  if (err instanceof ArticleConflictError) {
    void reply.code(409).send({ error: 'content_conflict' });
    return true;
  }
  if (err instanceof GovernanceAuditError) {
    void reply.code(503).send({ error: 'governance_unavailable' });
    return true;
  }
  if (err instanceof Error && err.message === 'vault_not_registered') {
    void reply.code(404).send({ error: 'vault_not_registered' });
    return true;
  }
  return false;
}

function formatAdminItem(row: {
  id: string;
  vaultId: string;
  accountId: string;
  submitterUsername: string | null;
  suggestedTitle: string | null;
  suggestedPath: string | null;
  sha256: string;
  bytes: number;
  status: string;
  createdAt: Date;
}) {
  return {
    id: row.id,
    vaultId: row.vaultId,
    accountId: row.accountId,
    submitterUsername: row.submitterUsername,
    suggestedTitle: row.suggestedTitle,
    suggestedPath: row.suggestedPath,
    sha256: row.sha256,
    bytes: row.bytes,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function kbAdminSubmissionRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Params: { vaultId: string }; Querystring: Static<typeof listQuery> }>(
    '/api/kb/admin/vaults/:vaultId/submissions',
    { preHandler: requireAdmin, schema: { querystring: listQuery } },
    async (req, reply) => {
      const { vaultId } = req.params;
      if (!VAULT_ID_RE.test(vaultId)) return reply.code(400).send({ error: 'invalid_vault_id' });
      if (kbIndexes.getTree(vaultId) === null) {
        return reply.code(404).send({ error: 'vault_not_registered' });
      }
      const q = req.query;
      const status = q.status ?? 'pending';
      try {
        const { total, submissions } = await listSubmissionsForAdmin(vaultId, {
          status,
          limit: q.limit ?? 50,
          offset: q.offset ?? 0,
        });
        return { total, submissions: submissions.map(formatAdminItem) };
      } catch (err) {
        if (mapReviewError(err, reply)) return;
        throw err;
      }
    },
  );

  app.get<{
    Params: { vaultId: string; id: string };
    Querystring: Static<typeof detailQuery>;
  }>(
    '/api/kb/admin/vaults/:vaultId/submissions/:id',
    { preHandler: requireAdmin, schema: { querystring: detailQuery } },
    async (req, reply) => {
      const { vaultId, id } = req.params;
      if (!VAULT_ID_RE.test(vaultId)) return reply.code(400).send({ error: 'invalid_vault_id' });
      try {
        const ctx = await getReviewContext(vaultId, id, req.query.targetPath);
        if (!ctx) return reply.code(404).send({ error: 'not_found' });
        return {
          submission: formatAdminItem(ctx.submission),
          content: ctx.submission.content,
          formal: ctx.formal,
        };
      } catch (err) {
        if (mapReviewError(err, reply)) return;
        throw err;
      }
    },
  );

  app.post<{
    Params: { vaultId: string; id: string };
    Body: Static<typeof approveBody>;
  }>(
    '/api/kb/admin/vaults/:vaultId/submissions/:id/approve',
    { preHandler: requireAdmin, schema: { body: approveBody } },
    async (req, reply) => {
      const { vaultId, id } = req.params;
      if (!VAULT_ID_RE.test(vaultId)) return reply.code(400).send({ error: 'invalid_vault_id' });
      const targetPath = normalizeReviewTargetPath(null, req.body.targetPath);
      if (!targetPath) return reply.code(400).send({ error: 'invalid_path' });
      try {
        const result = await approveSubmission(vaultId, id, {
          reviewerId: req.account!.id,
          targetPath,
          content: req.body.content,
          formalSha256: req.body.formalSha256,
        });
        return reply.code(200).send(result);
      } catch (err) {
        if (mapReviewError(err, reply)) return;
        throw err;
      }
    },
  );

  app.post<{ Params: { vaultId: string; id: string } }>(
    '/api/kb/admin/vaults/:vaultId/submissions/:id/reject',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const { vaultId, id } = req.params;
      if (!VAULT_ID_RE.test(vaultId)) return reply.code(400).send({ error: 'invalid_vault_id' });
      try {
        const result = await rejectSubmission(vaultId, id, req.account!.id);
        return result;
      } catch (err) {
        if (mapReviewError(err, reply)) return;
        throw err;
      }
    },
  );
}
