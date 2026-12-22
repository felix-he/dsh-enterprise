/**
 * @file 模型配置 HTTP
 * @desc §5.3 单条路由：官方密钥、已保存提供商、discover-models、默认模型、登录下发。
 * @author felix-he
 */
import type { FastifyInstance } from 'fastify';
import { Static, Type } from '@sinclair/typebox';
import { requireAdmin, requireUser } from '../auth/guard.js';
import { listProviderCatalog } from '../provider-catalog/store.js';
import { PROVIDER_PROTOCOLS } from '../provider-catalog/types.js';
import {
  applyDeepseekKey,
  applyProviderDelete,
  applyProviderUpsert,
  assembleProfile,
  MODEL_PROFILE_ERRORS,
  sortProvidersByCreatedAt,
  validateDefaultModel,
} from './apply.js';
import { discoverModelIds } from './discover.js';
import {
  deleteSavedProvider,
  ensureDeepseekOwnership,
  isDeepseekApiKeySaved,
  deleteDefaultModel,
  loadDefaultModel,
  loadModelSnapshot,
  saveDefaultModel,
  setDeepseekApiKey,
  upsertSavedProvider,
  getProviderApiKey,
} from './store.js';
import type { ModelEntry, SavedProviderRow } from './types.js';
import { INPUT_TYPES, PROVIDER_KINDS } from './types.js';

const protocolSchema = Type.Union([
  Type.Literal(PROVIDER_PROTOCOLS[0]),
  Type.Literal(PROVIDER_PROTOCOLS[1]),
  Type.Literal(PROVIDER_PROTOCOLS[2]),
]);

const reasoningSchema = Type.Object(
  {
    level: Type.String({ minLength: 1 }),
    sendValue: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);

const modelEntrySchema = Type.Object(
  {
    id: Type.String({ minLength: 1 }),
    displayName: Type.Optional(Type.String()),
    contextWindow: Type.Optional(Type.Number()),
    maxOutput: Type.Optional(Type.Number()),
    inputTypes: Type.Optional(
      Type.Array(Type.Union([Type.Literal(INPUT_TYPES[0]), Type.Literal(INPUT_TYPES[1])])),
    ),
    reasoningEfforts: Type.Optional(Type.Array(reasoningSchema)),
  },
  { additionalProperties: false },
);

const providerBodySchema = Type.Object(
  {
    kind: Type.Union([Type.Literal(PROVIDER_KINDS[0]), Type.Literal(PROVIDER_KINDS[1])]),
    providerId: Type.String({ minLength: 1, maxLength: 64 }),
    displayName: Type.Optional(Type.String({ maxLength: 256 })),
    protocol: protocolSchema,
    baseUrl: Type.String({ minLength: 1, maxLength: 2048 }),
    models: Type.Array(modelEntrySchema, { minItems: 1 }),
    reasoningEfforts: Type.Optional(Type.Array(reasoningSchema)),
    apiKey: Type.Optional(Type.String({ maxLength: 4096 })),
    clearApiKey: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false },
);

type ProviderBody = Static<typeof providerBodySchema>;

const deepseekPutSchema = Type.Object(
  {
    deepseekApiKey: Type.Optional(Type.String({ maxLength: 4096 })),
    clearDeepseekApiKey: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false },
);

const defaultModelPutSchema = Type.Object(
  {
    provider: Type.Optional(Type.String({ maxLength: 64 })),
    model: Type.Optional(Type.String({ maxLength: 256 })),
    reasoningEffort: Type.Optional(Type.String({ maxLength: 64 })),
  },
  { additionalProperties: false },
);

const discoverBodySchema = Type.Object(
  {
    protocol: protocolSchema,
    baseUrl: Type.String({ minLength: 1, maxLength: 2048 }),
  },
  { additionalProperties: false },
);

const discoverWithKeyBodySchema = Type.Object(
  {
    protocol: protocolSchema,
    baseUrl: Type.String({ minLength: 1, maxLength: 2048 }),
    apiKey: Type.String({ minLength: 1, maxLength: 4096 }),
  },
  { additionalProperties: false },
);

type DiscoverBody = Static<typeof discoverBodySchema>;
type DiscoverWithKeyBody = Static<typeof discoverWithKeyBodySchema>;

function toAdminProvider(row: SavedProviderRow) {
  return {
    kind: row.kind,
    providerId: row.providerId,
    displayName: row.displayName,
    protocol: row.protocol,
    baseUrl: row.baseUrl,
    apiKeyEnv: row.apiKeyEnv,
    apiKeySaved: !!(row.apiKey && row.apiKey.trim()),
    models: row.models as ModelEntry[],
  };
}

async function loadApplyContext() {
  const catalog = await listProviderCatalog();
  return { catalogProviderIds: catalog.map((row) => row.providerId) };
}

/**
 * 注册模型配置路由
 */
export async function modelProfileRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/admin/model-profile/deepseek-api-key', { preHandler: requireAdmin }, async () => {
    return { saved: await isDeepseekApiKeySaved() };
  });

  app.put<{ Body: Static<typeof deepseekPutSchema> }>(
    '/api/admin/model-profile/deepseek-api-key',
    { preHandler: requireAdmin, schema: { body: deepseekPutSchema } },
    async (req, reply) => {
      const snapshot = await loadModelSnapshot();
      const applied = applyDeepseekKey(snapshot, req.body);
      if (!applied.ok) return reply.code(400).send({ error: applied.error });
      await ensureDeepseekOwnership();
      await setDeepseekApiKey(applied.snapshot.deepseekApiKey);
      return { saved: await isDeepseekApiKeySaved() };
    },
  );

  app.delete(
    '/api/admin/model-profile/deepseek-api-key',
    { preHandler: requireAdmin },
    async () => {
      const snapshot = await loadModelSnapshot();
      const applied = applyDeepseekKey(snapshot, { clearDeepseekApiKey: true });
      if (!applied.ok) return { saved: false };
      await ensureDeepseekOwnership();
      await setDeepseekApiKey(null);
      return { saved: false };
    },
  );

  app.get('/api/admin/model-providers', { preHandler: requireAdmin }, async () => {
    const snapshot = await loadModelSnapshot();
    return {
      providers: sortProvidersByCreatedAt(snapshot.providers, 'desc').map(toAdminProvider),
    };
  });

  app.post<{ Body: ProviderBody }>(
    '/api/admin/model-providers',
    { preHandler: requireAdmin, schema: { body: providerBodySchema } },
    async (req, reply) => {
      const snapshot = await loadModelSnapshot();
      if (snapshot.providers.some((p) => p.providerId === req.body.providerId)) {
        return reply.code(409).send({ error: MODEL_PROFILE_ERRORS.providerIdDup });
      }
      const ctx = await loadApplyContext();
      const applied = applyProviderUpsert(snapshot, req.body, ctx);
      if (!applied.ok) return reply.code(400).send({ error: applied.error });
      const row = applied.snapshot.providers.find((p) => p.providerId === req.body.providerId);
      if (!row) return reply.code(500).send({ error: MODEL_PROFILE_ERRORS.invalidBody });
      try {
        await upsertSavedProvider(row);
      } catch (err) {
        if ((err as { code?: string }).code === '23505') {
          return reply.code(409).send({ error: MODEL_PROFILE_ERRORS.providerIdDup });
        }
        throw err;
      }
      return toAdminProvider(row);
    },
  );

  app.put<{ Body: ProviderBody; Params: { providerId: string } }>(
    '/api/admin/model-providers/:providerId',
    { preHandler: requireAdmin, schema: { body: providerBodySchema } },
    async (req, reply) => {
      if (req.params.providerId !== req.body.providerId) {
        return reply.code(400).send({ error: MODEL_PROFILE_ERRORS.providerId });
      }
      const snapshot = await loadModelSnapshot();
      const ctx = await loadApplyContext();
      const applied = applyProviderUpsert(snapshot, req.body, ctx);
      if (!applied.ok) return reply.code(400).send({ error: applied.error });
      const row = applied.snapshot.providers.find((p) => p.providerId === req.body.providerId);
      if (!row) return reply.code(500).send({ error: MODEL_PROFILE_ERRORS.invalidBody });
      await upsertSavedProvider(row);
      return toAdminProvider(row);
    },
  );

  app.delete<{ Params: { providerId: string } }>(
    '/api/admin/model-providers/:providerId',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const snapshot = await loadModelSnapshot();
      const applied = applyProviderDelete(snapshot, req.params.providerId);
      if (!applied.ok) return reply.code(404).send({ error: applied.error });
      await deleteSavedProvider(req.params.providerId);
      return { ok: true };
    },
  );

  app.post<{ Body: DiscoverWithKeyBody }>(
    '/api/admin/model-providers/discover-models',
    { preHandler: requireAdmin, schema: { body: discoverWithKeyBodySchema } },
    async (req, reply) => {
      const apiKey = req.body.apiKey.trim();
      const result = await discoverModelIds(
        { protocol: req.body.protocol, baseUrl: req.body.baseUrl },
        apiKey,
      );
      if (!result.ok) return reply.code(400).send({ error: result.error });
      return { models: result.models };
    },
  );

  app.post<{ Body: DiscoverBody; Params: { providerId: string } }>(
    '/api/admin/model-providers/:providerId/discover-models',
    { preHandler: requireAdmin, schema: { body: discoverBodySchema } },
    async (req, reply) => {
      const snapshot = await loadModelSnapshot();
      if (!snapshot.providers.some((p) => p.providerId === req.params.providerId)) {
        return reply.code(404).send({ error: MODEL_PROFILE_ERRORS.providerNotFound });
      }
      const apiKey = await getProviderApiKey(req.params.providerId);
      const result = await discoverModelIds(req.body, apiKey);
      if (!result.ok) return reply.code(400).send({ error: result.error });
      return { models: result.models };
    },
  );

  app.get('/api/admin/model-profile/default-model', { preHandler: requireAdmin }, async () => {
    return { defaultModel: await loadDefaultModel() };
  });

  app.put<{ Body: Static<typeof defaultModelPutSchema> }>(
    '/api/admin/model-profile/default-model',
    { preHandler: requireAdmin, schema: { body: defaultModelPutSchema } },
    async (req, reply) => {
      const snapshot = await loadModelSnapshot();
      const validated = validateDefaultModel(snapshot, req.body);
      if (!validated.ok) return reply.code(400).send({ error: validated.error });
      await saveDefaultModel(validated.value);
      return validated.value;
    },
  );

  app.delete('/api/admin/model-profile/default-model', { preHandler: requireAdmin }, async () => {
    await deleteDefaultModel();
    return { defaultModel: null };
  });

  app.get('/api/model-profile', { preHandler: requireUser }, async () => {
    const snapshot = await loadModelSnapshot();
    const defaultModel = await loadDefaultModel();
    return { ...assembleProfile(snapshot), defaultModel };
  });
}
