/**
 * @file 云 home 控制面内部路由
 * @desc 监督进程 Bearer 拉取物化载荷和已发布插件的 CLI tar。不读云 home 目录。
 * @author felix-he
 */
import type { FastifyInstance } from 'fastify';
import { isCatalogPluginEntryName } from '@dsh-enterprise/cloud-host/staged-tar';
import { requireCloudHost } from '../auth/cloud-host-guard.js';
import {
  buildCloudMaterializePayload,
  buildCloudRuntimeProbePayload,
  findAccountIdByUsername,
  latestCloudArtifact,
} from './materialize-payload.js';
import { listPublishedCloudReleases } from './runtime-releases.js';
import {
  buildPublishedPluginCliTar,
  findPublishedPluginByEntryName,
} from './plugin-action-prep.js';

export async function cloudHomeInternalRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    '/api/internal/cloud-homes/runtime/releases',
    { preHandler: requireCloudHost },
    async () => {
      const [versions, artifact] = await Promise.all([
        listPublishedCloudReleases(),
        latestCloudArtifact(),
      ]);
      return { versions, artifactSha256: artifact?.manifestSha256 ?? null };
    },
  );

  app.get('/api/internal/cloud-homes/runtime/probe', { preHandler: requireCloudHost }, async () =>
    buildCloudRuntimeProbePayload(),
  );

  app.get<{ Params: { username: string } }>(
    '/api/internal/cloud-homes/:username/materialize-payload',
    { preHandler: requireCloudHost },
    async (req, reply) => {
      const accountId = await findAccountIdByUsername(req.params.username);
      if (!accountId) return reply.code(404).send({ error: 'not_found' });
      const payload = await buildCloudMaterializePayload(accountId);
      return reply.send(payload);
    },
  );

  app.get<{ Querystring: { name?: string } }>(
    '/api/internal/cloud-homes/plugins/cli-tar',
    { preHandler: requireCloudHost },
    async (req, reply) => {
      const rawName = req.query.name;
      const name = (typeof rawName === 'string' ? rawName : '').trim();
      if (!isCatalogPluginEntryName(name)) {
        return reply.code(400).send({ error: 'invalid_entry' });
      }
      const published = await findPublishedPluginByEntryName(name);
      if (!published) return reply.code(404).send({ error: 'not_found' });
      try {
        const tar = await buildPublishedPluginCliTar(published);
        return reply.type('application/octet-stream').send(tar);
      } catch (err) {
        const code = (err as Error).message;
        if (code === 'sha256_mismatch' || code === 'invalid_bundle' || code === 'bundle_mismatch') {
          return reply.code(409).send({ error: code });
        }
        throw err;
      }
    },
  );
}
