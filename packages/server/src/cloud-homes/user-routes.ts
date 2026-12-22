/**
 * @file 云 home 员工路由
 * @desc 登录会话决定账号；只返回当前账号自有 home 的官方启动地址，响应不含控制面反代路径。
 * @author felix-he
 */
import type { FastifyInstance } from 'fastify';
import { CloudHostRequestError } from '@dsh-enterprise/cloud-host/client';
import { isProvisionableUsername } from '@dsh-enterprise/cloud-host';
import { requireUser } from '../auth/guard.js';
import { getCloudHostClient } from './client.js';
import { orchestrateUserPluginAction } from './plugin-action-orchestrate.js';

/**
 * 注册员工侧云 home 路由
 */
export async function cloudHomeUserRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/cloud-homes/me/entry', { preHandler: requireUser }, async (req, reply) => {
    const username = req.account!.username;
    const entry = await getCloudHostClient().getEntry(username);
    if (!entry) return reply.code(404).send({ error: 'not_found' });
    return entry;
  });

  app.post<{ Body: { username?: string; nonce?: string } }>(
    '/api/cloud-homes/plugin-action',
    async (req, reply) => {
      const bodyUser = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
      const nonce = typeof req.body?.nonce === 'string' ? req.body.nonce.trim() : '';
      if (nonce === '' || bodyUser === '') {
        return reply.code(400).send({ error: 'invalid_body' });
      }
      if (!isProvisionableUsername(bodyUser)) {
        return reply.code(400).send({ error: 'invalid_username' });
      }
      try {
        const view = await orchestrateUserPluginAction(bodyUser, nonce);
        return reply.send(view);
      } catch (err) {
        if (err instanceof CloudHostRequestError) {
          return reply.code(err.status).send({ error: err.code });
        }
        throw err;
      }
    },
  );
}
