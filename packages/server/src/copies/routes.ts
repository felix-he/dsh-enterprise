/**
 * @file 个人副本路由
 * @desc 用户副本零前置治理——复制即用，不审核不审计、随账号；创建/覆盖（最新 published
 *   版本实体复制）、列表、tar 下发。
 * @author felix-he
 */
import { createReadStream, statSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { Static, Type } from '@sinclair/typebox';
import { and, desc, eq } from 'drizzle-orm';
import { uuidv7 } from '@dsh-enterprise/shared';
import { db } from '../db/index.js';
import { presets, presetVersions, userCopies } from '../db/schema.js';
import { requireUser } from '../auth/guard.js';
import { bundleAbsPath } from '../presets/bundle-store.js';
import { copyAbsPath, copyTarPath, materializeCopyTar } from './store.js';

const createBody = Type.Object({ presetId: Type.String({ minLength: 1, maxLength: 64 }) });

/**
 * 个人副本域路由注册
 * @param app Fastify 实例
 */
export async function copyRoutes(app: FastifyInstance): Promise<void> {
  // 创建/覆盖副本：从该 preset 最新 published 版本实体复制（(accountId, copyId) 唯一 = 幂等覆盖）
  app.post<{ Body: Static<typeof createBody> }>(
    '/api/copies',
    { preHandler: requireUser, schema: { body: createBody } },
    async (req, reply) => {
      const { presetId } = req.body;
      const rows = await db
        .select({
          versionId: presetVersions.id,
          version: presetVersions.version,
          displayName: presets.displayName,
          bundlePath: presetVersions.bundlePath,
          bundleSha256: presetVersions.bundleSha256,
        })
        .from(presets)
        .innerJoin(presetVersions, eq(presetVersions.presetId, presets.presetId))
        .where(
          and(
            eq(presets.presetId, presetId),
            eq(presets.status, 'published'), // 源须 published（禁用/草稿不可复制）
            eq(presetVersions.status, 'published'),
          ),
        )
        .orderBy(desc(presetVersions.createdAt))
        .limit(1);
      const src = rows[0];
      if (!src) return reply.code(404).send({ error: 'preset 不存在或未发布' });

      const copyId = `copy-${presetId}`;
      materializeCopyTar(bundleAbsPath(src.bundlePath), req.account!.id, copyId);
      const rel = copyTarPath(req.account!.id, copyId);
      // upsert（幂等覆盖：同 (accountId, copyId) 更新源版本指针）
      await db
        .insert(userCopies)
        .values({
          id: uuidv7(),
          accountId: req.account!.id,
          copyId,
          sourcePresetId: presetId,
          sourceVersion: src.version,
          parentVersionId: src.versionId,
          displayName: src.displayName,
          bundlePath: rel,
          bundleSha256: src.bundleSha256,
        })
        .onConflictDoUpdate({
          target: [userCopies.accountId, userCopies.copyId],
          set: {
            sourceVersion: src.version,
            parentVersionId: src.versionId,
            displayName: src.displayName,
            bundlePath: rel,
            bundleSha256: src.bundleSha256,
          },
        });
      return {
        copyId,
        sourcePresetId: presetId,
        sourceVersion: src.version,
        sha256: src.bundleSha256,
      };
    },
  );

  // 本人副本列表
  app.get('/api/copies', { preHandler: requireUser }, async (req) => {
    const rows = await db
      .select({
        copyId: userCopies.copyId,
        sourcePresetId: userCopies.sourcePresetId,
        sourceVersion: userCopies.sourceVersion,
        displayName: userCopies.displayName,
        bundleSha256: userCopies.bundleSha256,
        createdAt: userCopies.createdAt,
      })
      .from(userCopies)
      .where(eq(userCopies.accountId, req.account!.id))
      .orderBy(desc(userCopies.createdAt));
    return { copies: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })) };
  });

  // 副本 tar 下发（属主校验：副本账号私有）
  app.get('/api/copies/:copyId/download', { preHandler: requireUser }, async (req, reply) => {
    const { copyId } = req.params as { copyId: string };
    const rows = await db
      .select({ bundlePath: userCopies.bundlePath })
      .from(userCopies)
      .where(and(eq(userCopies.copyId, copyId), eq(userCopies.accountId, req.account!.id)))
      .limit(1);
    const row = rows[0];
    if (!row) return reply.code(404).send({ error: '副本不存在' });
    const abs = copyAbsPath(row.bundlePath);
    let stat: ReturnType<typeof statSync>;
    try {
      stat = statSync(abs);
    } catch {
      return reply.code(404).send({ error: '副本内容缺失' });
    }
    reply.header('content-length', stat.size);
    reply.type('application/octet-stream');
    return reply.send(createReadStream(abs));
  });
}
