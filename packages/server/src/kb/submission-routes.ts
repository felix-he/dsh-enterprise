/**
 * @file KCT 投稿与我的投稿路由（收件落盘）
 * @desc 投稿不进正式库审计；成功记 governance submission。
 * @author felix-he
 */
import type { FastifyInstance } from 'fastify';
import { Static, Type } from '@sinclair/typebox';
import { denyVault, isAllowed, requireKct, type Kct } from './kct-route-guard.js';
import { kbIndexes } from './search-index.js';
import { KbPathError, VAULT_ID_RE } from './store.js';
import {
  createSubmission,
  getSubmissionForAccount,
  listSubmissionsForAccount,
  statsSubmissionsForAccount,
  SubmissionTooLargeError,
  VaultNotRegisteredError,
} from './submission.js';

function canSubmit(kct: Kct, vaultId: string): boolean {
  const v = kct.vaults.find((x) => x.vaultId === vaultId);
  return !!v?.canWrite;
}

const postBody = Type.Object({
  // 体积由 createSubmission + submissionMaxBytes() 裁决为 413；不以字符上限早于业务层拦断
  content: Type.String({ minLength: 1 }),
  suggestedTitle: Type.Optional(Type.String({ maxLength: 128 })),
  suggestedPath: Type.Optional(Type.String({ maxLength: 512 })),
});

const listQuery = Type.Object({
  vaultId: Type.Optional(Type.String({ maxLength: 64 })),
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 200, default: 50 })),
  offset: Type.Optional(Type.Integer({ minimum: 0, default: 0 })),
});

type ListQuery = Static<typeof listQuery>;

function formatSubmissionItem(row: {
  id: string;
  vaultId: string;
  status: string;
  suggestedTitle: string | null;
  suggestedPath: string | null;
  sha256: string;
  bytes: number;
  createdAt: Date;
}) {
  return {
    id: row.id,
    vaultId: row.vaultId,
    status: row.status,
    suggestedTitle: row.suggestedTitle,
    suggestedPath: row.suggestedPath,
    sha256: row.sha256,
    bytes: row.bytes,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function kbSubmissionRoutes(app: FastifyInstance): Promise<void> {
  app.post<{ Params: { vaultId: string }; Body: Static<typeof postBody> }>(
    '/api/kb/vaults/:vaultId/submissions',
    { preHandler: requireKct, schema: { body: postBody } },
    async (req, reply) => {
      const { vaultId } = req.params;
      const kct = req.kct!;
      if (!VAULT_ID_RE.test(vaultId)) return reply.code(400).send({ error: 'invalid_vault_id' });
      if (!isAllowed(kct, vaultId)) {
        return denyVault(req, reply, vaultId, null);
      }
      if (!canSubmit(kct, vaultId)) {
        return denyVault(req, reply, vaultId, null);
      }
      if (kbIndexes.getTree(vaultId) === null) {
        return reply.code(404).send({ error: 'vault_not_registered' });
      }
      try {
        const created = await createSubmission({
          accountId: kct.accountId,
          vaultId,
          content: req.body.content,
          suggestedTitle: req.body.suggestedTitle,
          suggestedPath: req.body.suggestedPath,
        });
        return reply.code(201).send(formatSubmissionItem(created));
      } catch (err) {
        if (err instanceof VaultNotRegisteredError) {
          return reply.code(404).send({ error: 'vault_not_registered' });
        }
        if (err instanceof SubmissionTooLargeError) {
          return reply.code(413).send({ error: 'submission_too_large' });
        }
        if (err instanceof KbPathError) {
          return reply.code(400).send({ error: 'invalid_suggested_path' });
        }
        throw err;
      }
    },
  );

  app.get('/api/kb/submissions/stats', { preHandler: requireKct }, async (req) => {
    const kct = req.kct!;
    const stats = await statsSubmissionsForAccount(kct.accountId);
    return stats;
  });

  app.get<{ Querystring: ListQuery }>(
    '/api/kb/submissions',
    { preHandler: requireKct, schema: { querystring: listQuery } },
    async (req) => {
      const kct = req.kct!;
      const q = req.query;
      if (q.vaultId && !VAULT_ID_RE.test(q.vaultId)) {
        return { total: 0, submissions: [] };
      }
      const limit = q.limit ?? 50;
      const offset = q.offset ?? 0;
      const { total, submissions } = await listSubmissionsForAccount(kct.accountId, {
        vaultId: q.vaultId,
        limit,
        offset,
      });
      return { total, submissions: submissions.map(formatSubmissionItem) };
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/kb/submissions/:id',
    { preHandler: requireKct },
    async (req, reply) => {
      const kct = req.kct!;
      const detail = await getSubmissionForAccount(kct.accountId, req.params.id);
      if (!detail) return reply.code(404).send({ error: 'not_found' });
      return {
        ...formatSubmissionItem(detail),
        content: detail.content,
      };
    },
  );
}
