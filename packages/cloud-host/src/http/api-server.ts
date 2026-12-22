/**
 * @file 监督进程 HTTP 命令面
 * @desc 默认监听回环，可由配置改听局域网；Authorization Bearer 与 CLOUD_HOST_TOKEN 一致；token 不进响应正文与日志字段。
 * @author felix-he
 */
import type { CloudHomeMaterializePayload } from '@dsh-enterprise/shared';
import Fastify from 'fastify';
import type { CloudHomeSupervisor } from '../homes/supervisor.js';
import { PluginActionError, type PluginActionRequest } from '../homes/plugin-action-runner.js';

export interface ApiServerOptions {
  listenHost: string;
  listenPort: number;
  token: string;
  supervisor: CloudHomeSupervisor;
}

/** 校验 Authorization Bearer 是否与监督进程 token 一致 */
function bearerOk(header: string | undefined, token: string): boolean {
  if (!header?.startsWith('Bearer ')) return false;
  const got = header.slice('Bearer '.length);
  return got.length > 0 && got === token;
}

/** 去掉查询串后的请求路径 */
function pathOnly(url: string): string {
  const q = url.indexOf('?');
  return q === -1 ? url : url.slice(0, q);
}

/** 同站桥页：hash 携带目标入口 URL，由脚本校验后 location.replace，避免跨站 Strict cookie 丢失 */
const ENTRY_BRIDGE_HTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>打开云 home</title>
</head>
<body>
<script>
(function () {
  var err = '无法打开该云 home';
  try {
    var raw = location.hash.slice(1);
    if (!raw) {
      document.body.textContent = err;
      return;
    }
    var target = decodeURIComponent(raw);
    var u = new URL(target);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      document.body.textContent = err;
      return;
    }
    if (u.protocol !== location.protocol) {
      document.body.textContent = err;
      return;
    }
    if (u.hostname !== location.hostname) {
      document.body.textContent = err;
      return;
    }
    if (u.username || u.password) {
      document.body.textContent = err;
      return;
    }
    if (u.pathname !== '/') {
      document.body.textContent = err;
      return;
    }
    var token = u.searchParams.get('token');
    if (!token) {
      document.body.textContent = err;
      return;
    }
    location.replace(u.href);
  } catch (e) {
    document.body.textContent = err;
  }
})();
</script>
</body>
</html>`;

/**
 * 构建监督进程 Fastify 实例（未 listen）
 */
export async function buildSupervisorApp(options: ApiServerOptions) {
  const app = Fastify({ logger: true });
  const { token, supervisor } = options;

  app.addHook('onRequest', async (req, reply) => {
    if (req.method === 'GET' && pathOnly(req.url) === '/entry-bridge') {
      return;
    }
    if (!bearerOk(req.headers.authorization, token)) {
      await reply.code(401).send({ error: 'unauthorized' });
    }
  });

  app.get('/entry-bridge', async (_req, reply) => {
    return reply
      .header('Content-Type', 'text/html; charset=utf-8')
      .header('Cache-Control', 'no-store')
      .send(ENTRY_BRIDGE_HTML);
  });

  app.post<{ Params: { username: string } }>('/homes/:username/provision', async (req, reply) => {
    try {
      const result = await supervisor.provision(req.params.username);
      return reply.send(result);
    } catch (err) {
      if ((err as Error).message === 'invalid_username') {
        return reply.code(400).send({ error: 'invalid_username' });
      }
      throw err;
    }
  });

  app.post<{ Params: { username: string } }>('/homes/:username/stop', async (req, reply) => {
    const row = await supervisor.get(req.params.username);
    if (!row) return reply.code(404).send({ error: 'not_found' });
    const result = await supervisor.stop(req.params.username);
    return reply.send(result);
  });

  app.post<{ Params: { username: string } }>('/homes/:username/start', async (req, reply) => {
    const row = await supervisor.get(req.params.username);
    if (!row) return reply.code(404).send({ error: 'not_found' });
    const result = await supervisor.start(req.params.username);
    return reply.send(result);
  });

  app.get<{ Params: { username: string } }>('/homes/:username', async (req, reply) => {
    const row = await supervisor.get(req.params.username);
    if (!row) return reply.code(404).send({ error: 'not_found' });
    return reply.send(row);
  });

  app.get<{ Params: { username: string } }>('/homes/:username/entry', async (req, reply) => {
    const row = await supervisor.get(req.params.username);
    if (!row) return reply.code(404).send({ error: 'not_found' });
    const entry = await supervisor.getEntry(req.params.username);
    if (!entry) return reply.code(404).send({ error: 'not_found' });
    return reply.send(entry);
  });

  app.get<{ Params: { username: string } }>('/homes/:username/plugins', async (req, reply) => {
    const view = supervisor.listInstalledPlugins(req.params.username);
    if (!view) return reply.code(404).send({ error: 'not_found' });
    return reply.send(view);
  });

  app.get('/homes', async () => await supervisor.list());

  app.get('/runtime', async () => supervisor.getApprovedRuntime());

  app.post<{ Body: { versions?: string[]; artifactSha256?: string } }>(
    '/runtime/preparations/status',
    async (req, reply) => {
      const versions = req.body?.versions;
      if (!Array.isArray(versions) || !versions.every((version) => typeof version === 'string')) {
        return reply.code(400).send({ error: 'invalid_body' });
      }
      return {
        preparations: supervisor.getRuntimePreparations(versions, req.body.artifactSha256 ?? null),
      };
    },
  );
  app.post<{ Params: { version: string } }>(
    '/runtime/preparations/:version/retry',
    async (req, reply) => {
      try {
        supervisor.retryRuntimePreparation(req.params.version);
        return reply.code(202).send({ ok: true });
      } catch (error) {
        if ((error as Error).message === 'invalid_version')
          return reply.code(400).send({ error: 'invalid_version' });
        throw error;
      }
    },
  );

  app.post<{ Params: { username: string }; Body: CloudHomeMaterializePayload }>(
    '/homes/:username/materialize',
    async (req, reply) => {
      const row = await supervisor.get(req.params.username);
      if (!row) return reply.code(404).send({ error: 'not_found' });
      try {
        const result = await supervisor.materialize(req.params.username, req.body);
        return reply.send(result);
      } catch (err) {
        if ((err as Error).message === 'materialize_failed') {
          return reply.code(409).send({ error: 'materialize_failed' });
        }
        if ((err as Error).message === 'egress_apply_failed') {
          return reply.code(502).send({ error: 'egress_apply_failed' });
        }
        throw err;
      }
    },
  );

  app.post<{
    Params: { username: string };
    Body: PluginActionRequest | { nonce?: string };
  }>('/homes/:username/plugin-action', async (req, reply) => {
    const row = await supervisor.get(req.params.username);
    if (!row) return reply.code(404).send({ error: 'not_found' });
    const body = (req.body ?? {}) as Record<string, unknown>;
    let request: PluginActionRequest;
    if (typeof body.nonce === 'string' && body.nonce.trim() !== '') {
      request = { mode: 'nonce', nonce: body.nonce.trim() };
    } else if (
      (body.operation === 'install' || body.operation === 'remove') &&
      typeof body.entryName === 'string' &&
      body.entryName.trim() !== ''
    ) {
      const entryName = body.entryName.trim();
      const packageName =
        typeof body.packageName === 'string' && body.packageName.trim() !== ''
          ? body.packageName.trim()
          : entryName;
      request = {
        mode: 'direct',
        operation: body.operation,
        entryName,
        packageName,
      };
    } else {
      return reply.code(400).send({ error: 'invalid_body' });
    }
    try {
      const view = await supervisor.pluginAction(req.params.username, request);
      return reply.send(view);
    } catch (err) {
      if (err instanceof PluginActionError) {
        const code = err.code;
        if (code === 'nonce_mismatch') return reply.code(403).send({ error: code });
        if (code === 'tar_missing' || code === 'not_published' || code === 'registry_unavailable') {
          return reply.code(409).send({ error: code });
        }
        if (code === 'tar_unavailable') return reply.code(502).send({ error: code });
        if (code === 'cli_failed') return reply.code(502).send({ error: code });
        if (code === 'container_not_running') return reply.code(409).send({ error: code });
        if (code === 'egress_unavailable' || code === 'registry_unavailable') {
          return reply.code(409).send({ error: code });
        }
        return reply.code(400).send({ error: code });
      }
      throw err;
    }
  });

  app.post<{ Body: { packageName?: string; version?: string } }>(
    '/plugins/unpublish-sweep',
    async (req, reply) => {
      const packageName = req.body?.packageName?.trim();
      const version = req.body?.version?.trim();
      if (!packageName || !version) {
        return reply.code(400).send({ error: 'invalid_body' });
      }
      await supervisor.sweepUnpublishedPlugin(packageName, version);
      return reply.send({ ok: true });
    },
  );

  app.post<{ Body: { desktopVersion?: string; artifactSha256?: string } }>(
    '/runtime/approve',
    async (req, reply) => {
      const version = req.body?.desktopVersion;
      if (typeof version !== 'string' || version.trim() === '') {
        return reply.code(400).send({ error: 'invalid_version' });
      }
      try {
        const result = await supervisor.approveRuntime(version, req.body.artifactSha256 ?? null);
        return reply.send(result);
      } catch (err) {
        const code = (err as Error).message;
        if (code === 'runtime_not_ready') {
          return reply.code(409).send({ error: code });
        }
        if (code === 'invalid_version') {
          return reply.code(400).send({ error: 'invalid_version' });
        }
        if (code === 'egress_reapply_failed') {
          return reply.code(502).send({ error: 'egress_reapply_failed' });
        }
        throw err;
      }
    },
  );

  return app;
}

/**
 * 按配置的地址监听。默认是回环；分机部署时听局域网，调用方仍须带 Bearer。
 */
export async function listenSupervisorApp(
  options: ApiServerOptions,
): Promise<ReturnType<typeof Fastify>> {
  const app = await buildSupervisorApp(options);
  await app.listen({ host: options.listenHost, port: options.listenPort });
  return app;
}
