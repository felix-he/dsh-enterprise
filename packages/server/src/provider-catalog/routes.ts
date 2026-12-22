/**
 * @file 预设提供商目录路由
 * @desc 管理员按条读写。GET 列表，POST 新增，PUT/DELETE 按内部 id。非管理员拒绝。
 * @author felix-he
 */
import type { FastifyInstance } from 'fastify';
import { Static, Type } from '@sinclair/typebox';
import { requireAdmin } from '../auth/guard.js';
import { applyCatalogProvider, CATALOG_ERRORS } from './apply.js';
import {
  deleteProviderCatalog,
  insertProviderCatalog,
  listProviderCatalog,
  providerIdTaken,
  updateProviderCatalog,
} from './store.js';
import { PROVIDER_PROTOCOLS } from './types.js';

const endpointSchema = Type.Object(
  {
    protocol: Type.Union([
      Type.Literal(PROVIDER_PROTOCOLS[0]),
      Type.Literal(PROVIDER_PROTOCOLS[1]),
      Type.Literal(PROVIDER_PROTOCOLS[2]),
    ]),
    baseUrl: Type.String({ minLength: 1, maxLength: 2048 }),
  },
  { additionalProperties: false },
);

const bodySchema = Type.Object(
  {
    providerId: Type.String({ minLength: 1, maxLength: 64 }),
    displayName: Type.String({ minLength: 1, maxLength: 256 }),
    endpoints: Type.Array(endpointSchema, { minItems: 1 }),
  },
  { additionalProperties: false },
);

type Body = Static<typeof bodySchema>;

function isUniqueViolation(err: unknown): boolean {
  return (err as { code?: string }).code === '23505';
}

/**
 * 注册预设提供商目录路由
 * @param app Fastify 实例
 */
export async function providerCatalogRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/admin/provider-catalog', { preHandler: requireAdmin }, async () => {
    return { providers: await listProviderCatalog() };
  });

  app.post<{ Body: Body }>(
    '/api/admin/provider-catalog',
    { preHandler: requireAdmin, schema: { body: bodySchema } },
    async (req, reply) => {
      const applied = applyCatalogProvider(req.body);
      if (!applied.ok) return reply.code(400).send({ error: applied.error });
      if (await providerIdTaken(applied.input.providerId)) {
        return reply.code(409).send({ error: CATALOG_ERRORS.providerIdTaken });
      }
      try {
        return await insertProviderCatalog(applied.input);
      } catch (err) {
        if (isUniqueViolation(err)) {
          return reply.code(409).send({ error: CATALOG_ERRORS.providerIdTaken });
        }
        throw err;
      }
    },
  );

  app.put<{ Body: Body; Params: { id: string } }>(
    '/api/admin/provider-catalog/:id',
    { preHandler: requireAdmin, schema: { body: bodySchema } },
    async (req, reply) => {
      const applied = applyCatalogProvider(req.body);
      if (!applied.ok) return reply.code(400).send({ error: applied.error });
      if (await providerIdTaken(applied.input.providerId, req.params.id)) {
        return reply.code(409).send({ error: CATALOG_ERRORS.providerIdTaken });
      }
      try {
        const row = await updateProviderCatalog(req.params.id, applied.input);
        if (!row) return reply.code(404).send({ error: CATALOG_ERRORS.notFound });
        return row;
      } catch (err) {
        if (isUniqueViolation(err)) {
          return reply.code(409).send({ error: CATALOG_ERRORS.providerIdTaken });
        }
        throw err;
      }
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/admin/provider-catalog/:id',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const removed = await deleteProviderCatalog(req.params.id);
      if (!removed) return reply.code(404).send({ error: CATALOG_ERRORS.notFound });
      return { ok: true };
    },
  );
}
