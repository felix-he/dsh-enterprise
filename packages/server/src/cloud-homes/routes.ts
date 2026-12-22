/**
 * @file 云 home 治理路由
 * @desc 管理员命令转发至监督进程；账号不存在 404 且不调用监督进程。
 * @author felix-he
 */
import type { FastifyInstance } from 'fastify';
import { and, eq } from 'drizzle-orm';
import { CloudHostRequestError } from '@dsh-enterprise/cloud-host/client';
import { requireAdmin } from '../auth/guard.js';
import { db } from '../db/index.js';
import { accounts, desktopPackages } from '../db/schema.js';
import { getCloudHostClient, supervisorBaseUrl } from './client.js';
import {
  buildCloudMaterializePayload,
  findAccountIdByUsername,
  latestCloudArtifact,
} from './materialize-payload.js';
import { listPublishedCloudReleases } from './runtime-releases.js';
import { orchestrateAdminPluginAction } from './plugin-action-orchestrate.js';
import { PLATFORM as DESKTOP_PLATFORM } from '../desktop-packages/decisions.js';

/** 监督进程同站桥页地址（不含 token） */
function cloudHomeEntryBridgeUrl(): string {
  const base = supervisorBaseUrl().replace(/\/+$/, '');
  return `${base}/entry-bridge`;
}

/** 按用户名查账号是否存在 */
async function findAccount(username: string) {
  const rows = await db
    .select({ username: accounts.username })
    .from(accounts)
    .where(eq(accounts.username, username))
    .limit(1);
  return rows[0] ?? null;
}

/** 校验桌面版本已发布（win-x64） */
async function findPublishedDesktopVersion(version: string) {
  const rows = await db
    .select({ version: desktopPackages.version, status: desktopPackages.status })
    .from(desktopPackages)
    .where(
      and(eq(desktopPackages.version, version), eq(desktopPackages.platform, DESKTOP_PLATFORM)),
    )
    .limit(1);
  const row = rows[0];
  if (!row || row.status !== 'published') return null;
  return row.version;
}

/**
 * 注册云 home 管理员路由
 */
export async function cloudHomeAdminRoutes(app: FastifyInstance) {
  app.post<{ Params: { username: string } }>(
    '/api/admin/cloud-homes/:username/provision',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const account = await findAccount(req.params.username);
      if (!account) return reply.code(404).send({ error: 'not_found' });
      const result = await getCloudHostClient().provision(req.params.username);
      return reply.send(result);
    },
  );

  app.post<{ Params: { username: string } }>(
    '/api/admin/cloud-homes/:username/stop',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const account = await findAccount(req.params.username);
      if (!account) return reply.code(404).send({ error: 'not_found' });
      const existing = await getCloudHostClient().get(req.params.username);
      if (!existing) return reply.code(404).send({ error: 'not_provisioned' });
      const result = await getCloudHostClient().stop(req.params.username);
      return reply.send(result);
    },
  );

  app.post<{ Params: { username: string } }>(
    '/api/admin/cloud-homes/:username/start',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const account = await findAccount(req.params.username);
      if (!account) return reply.code(404).send({ error: 'not_found' });
      const existing = await getCloudHostClient().get(req.params.username);
      if (!existing) return reply.code(404).send({ error: 'not_provisioned' });
      const result = await getCloudHostClient().start(req.params.username);
      return reply.send(result);
    },
  );

  app.get<{ Params: { username: string } }>(
    '/api/admin/cloud-homes/:username',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const account = await findAccount(req.params.username);
      if (!account) return reply.code(404).send({ error: 'not_found' });
      const row = await getCloudHostClient().get(req.params.username);
      if (!row) return reply.code(404).send({ error: 'not_provisioned' });
      return reply.send(row);
    },
  );

  app.get<{ Params: { username: string } }>(
    '/api/admin/cloud-homes/:username/entry',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const account = await findAccount(req.params.username);
      if (!account) return reply.code(404).send({ error: 'not_found' });
      const home = await getCloudHostClient().get(req.params.username);
      if (!home) return reply.code(404).send({ error: 'not_provisioned' });
      const entry = await getCloudHostClient().getEntry(req.params.username);
      if (!entry) return reply.code(404).send({ error: 'not_found' });
      return reply.send({ url: entry.url, bridge: cloudHomeEntryBridgeUrl() });
    },
  );

  app.get<{ Params: { username: string } }>(
    '/api/admin/cloud-homes/:username/plugins',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const account = await findAccount(req.params.username);
      if (!account) return reply.code(404).send({ error: 'not_found' });
      const home = await getCloudHostClient().get(req.params.username);
      if (!home) return reply.code(404).send({ error: 'not_provisioned' });
      const view = await getCloudHostClient().listInstalledPlugins(req.params.username);
      return reply.send(view);
    },
  );

  app.get('/api/admin/cloud-homes', { preHandler: requireAdmin }, async () =>
    getCloudHostClient().list(),
  );

  app.get('/api/admin/cloud-homes/runtime', { preHandler: requireAdmin }, async () =>
    getCloudHostClient().getApprovedRuntime(),
  );

  app.get('/api/admin/cloud-homes/runtime/candidates', { preHandler: requireAdmin }, async () => {
    const [versions, artifact] = await Promise.all([
      listPublishedCloudReleases(),
      latestCloudArtifact(),
    ]);
    return getCloudHostClient().listRuntimePreparations(versions, artifact?.manifestSha256 ?? null);
  });

  app.post<{ Params: { version: string } }>(
    '/api/admin/cloud-homes/runtime/:version/retry',
    { preHandler: requireAdmin },
    async (req, reply) => {
      if (!(await findPublishedDesktopVersion(req.params.version))) {
        return reply.code(409).send({ error: 'not_approvable' });
      }
      const result = await getCloudHostClient().retryRuntimePreparation(req.params.version);
      return reply.code(202).send(result);
    },
  );

  app.post<{ Params: { username: string } }>(
    '/api/admin/cloud-homes/:username/materialize',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const account = await findAccount(req.params.username);
      if (!account) return reply.code(404).send({ error: 'not_found' });
      const existing = await getCloudHostClient().get(req.params.username);
      if (!existing) return reply.code(404).send({ error: 'not_provisioned' });
      const accountId = await findAccountIdByUsername(req.params.username);
      if (!accountId) return reply.code(404).send({ error: 'not_found' });
      const payload = await buildCloudMaterializePayload(accountId);
      try {
        const view = await getCloudHostClient().materialize(req.params.username, payload);
        return reply.send(view);
      } catch (err) {
        if (err instanceof CloudHostRequestError && err.code === 'materialize_failed') {
          return reply.code(409).send({ error: 'materialize_failed' });
        }
        throw err;
      }
    },
  );

  app.post<{
    Params: { username: string };
    Body: { operation?: string; entryName?: string };
  }>(
    '/api/admin/cloud-homes/:username/plugin-action',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const account = await findAccount(req.params.username);
      if (!account) return reply.code(404).send({ error: 'not_found' });
      const op = req.body?.operation;
      const entryName = req.body?.entryName;
      if ((op !== 'install' && op !== 'remove') || typeof entryName !== 'string') {
        return reply.code(400).send({ error: 'invalid_body' });
      }
      try {
        const view = await orchestrateAdminPluginAction(req.params.username, op, entryName);
        return reply.send(view);
      } catch (err) {
        if (err instanceof CloudHostRequestError) {
          return reply.code(err.status).send({ error: err.code });
        }
        throw err;
      }
    },
  );

  app.post<{ Body: { desktopVersion?: string } }>(
    '/api/admin/cloud-homes/runtime/approve',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const raw = req.body?.desktopVersion;
      if (typeof raw !== 'string' || raw.trim() === '') {
        return reply.code(400).send({ error: 'invalid_version' });
      }
      const desktopVersion = raw.trim();
      const published = await findPublishedDesktopVersion(desktopVersion);
      if (!published) {
        return reply.code(409).send({ error: 'not_approvable' });
      }
      try {
        const artifact = await latestCloudArtifact();
        const result = await getCloudHostClient().approveRuntime(
          desktopVersion,
          artifact?.manifestSha256 ?? null,
        );
        return reply.send(result);
      } catch (err) {
        if (err instanceof CloudHostRequestError && err.status === 409) {
          return reply.code(409).send({ error: err.code });
        }
        throw err;
      }
    },
  );
}
