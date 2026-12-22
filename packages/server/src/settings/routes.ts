/**
 * @file 全局配置
 * @desc admin 配置（settings 白名单键）。模型密钥下发见 GET /api/model-profile。
 * @author felix-he
 */
import type { FastifyInstance } from 'fastify';
import { Static, Type } from '@sinclair/typebox';
import { db } from '../db/index.js';
import { settings } from '../db/schema.js';
import { requireAdmin } from '../auth/guard.js';
import { hasDeepseekOwnership } from '../model-profile/store.js';

// 可配置键白名单（新增配置项在此登记）
const ALLOWED_KEYS = new Set(['deepseek_api_key']);

const SETTINGS_ERRORS = {
  deepseekOwnedByModelProfile: '官方 DeepSeek 密钥已由模型模块管理，请使用模型配置接口写入或清除',
} as const;

const putBody = Type.Object({
  value: Type.String({ minLength: 1, maxLength: 4096 }),
});

/**
 * 配置域路由注册
 * @param app Fastify 实例
 */
export async function settingsRoutes(app: FastifyInstance): Promise<void> {
  app.put<{ Body: Static<typeof putBody> }>(
    '/api/settings/:key',
    { preHandler: requireAdmin, schema: { body: putBody } },
    async (req, reply) => {
      const key = (req.params as { key: string }).key;
      if (!ALLOWED_KEYS.has(key)) {
        return reply.code(400).send({ error: `不支持的配置键: ${key}` });
      }
      if (key === 'deepseek_api_key' && (await hasDeepseekOwnership())) {
        return reply.code(400).send({ error: SETTINGS_ERRORS.deepseekOwnedByModelProfile });
      }
      await db
        .insert(settings)
        .values({ key, value: req.body.value })
        .onConflictDoUpdate({
          target: settings.key,
          set: { value: req.body.value, updatedAt: new Date() },
        });
      return { ok: true };
    },
  );
}
