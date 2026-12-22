/**
 * @file 监督进程 Bearer 守卫
 * @desc Authorization Bearer 与 CLOUD_HOST_TOKEN 一致时放行；不注入用户会话。
 * @author felix-he
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { requireUser } from './guard.js';

export function cloudHostBearerOk(req: FastifyRequest): boolean {
  const expected = process.env.CLOUD_HOST_TOKEN?.trim();
  if (!expected) return false;
  const token = bearerToken(req);
  return Boolean(token && token === expected);
}

function bearerToken(req: FastifyRequest): string | null {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return null;
  return header.slice('Bearer '.length);
}

/** 监督进程调用控制面内部物化接口 */
export async function requireCloudHost(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (!cloudHostBearerOk(req)) {
    await reply.code(401).send({ error: 'unauthorized' });
  }
}

/** 用户会话或监督进程 Bearer（下载装配包/专家 bundle） */
export async function requireUserOrCloudHost(
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  if (cloudHostBearerOk(req)) return;
  await requireUser(req, reply);
}
