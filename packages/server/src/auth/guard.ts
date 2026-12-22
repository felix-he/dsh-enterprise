/**
 * @file 路由守卫
 * @desc 用户 Bearer 会话 / 管理员 / 母机 token 守卫，路由级声明式挂载：
 *   requireUser（用户会话）、requireAdmin（管理员）、requireMachine（母机 token）、
 *   requireMachineOrSubmitter（preset 上传双通道）、requireExtensionSubmitter（插件市场提交）。
 * @author felix-he
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { machines } from '../db/schema.js';
import { resolveSession, sha256Hex, type SessionAccount } from './session.js';
import { EXTENSION_SUBMIT_SCOPE, resolveSubmitCredential } from './submit-credentials.js';

declare module 'fastify' {
  interface FastifyRequest {
    account?: SessionAccount;
    machine?: { id: string; name: string };
  }
}

function bearerToken(req: FastifyRequest): string | null {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return null;
  return header.slice('Bearer '.length);
}

/**
 * 用户会话守卫：Bearer token 解析为账号并注入 req.account；无效/过期/禁用统一 401
 * @param req 请求（成功时注入 req.account）
 * @param reply 用于回写 401
 */
export async function requireUser(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const token = bearerToken(req);
  const account = token ? await resolveSession(token) : null;
  if (!account) {
    await reply.code(401).send({ error: 'unauthorized' });
    return;
  }
  req.account = account;
}

/**
 * 管理员守卫：requireUser 基础上校验 admin 角色，非 admin 403
 * @param req 请求（成功时已注入 req.account）
 * @param reply 用于回写 401 / 403
 */
export async function requireAdmin(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  await requireUser(req, reply);
  if (reply.sent) return;
  if (req.account?.role !== 'admin') {
    await reply.code(403).send({ error: 'forbidden' });
  }
}

/**
 * 母机守卫：x-machine-token 按 sha256 匹配 machines 表，命中注入 req.machine，否则统一 401
 * @param req 请求（成功时注入 req.machine）
 * @param reply 用于回写 401
 */
export async function requireMachine(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const token = req.headers['x-machine-token'];
  if (typeof token !== 'string' || token.length === 0) {
    await reply.code(401).send({ error: 'unauthorized' });
    return;
  }
  const rows = await db
    .select({ id: machines.id, name: machines.name })
    .from(machines)
    .where(eq(machines.apiTokenHash, sha256Hex(token)))
    .limit(1);
  const machine = rows[0];
  if (!machine) {
    await reply.code(401).send({ error: 'unauthorized' });
    return;
  }
  req.machine = machine;
  // last_seen 尽力更新，不阻塞请求
  void db.update(machines).set({ lastSeenAt: new Date() }).where(eq(machines.id, machine.id));
}

/**
 * preset 上传通道认证：machine token（既有脚本/CI 通道，行为零回归）或
 * ENTERPRISE_SUBMIT 短期凭据（账号通道；req.account 携带实时角色供谱系判定）。
 * 机器头优先——两种凭据形态互不歧义（x-machine-token vs Bearer）。
 * @param req 请求（成功时注入 req.machine 或 req.account）
 * @param reply 用于回写 401
 */
export async function requireMachineOrSubmitter(
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const machineToken = req.headers['x-machine-token'];
  if (typeof machineToken === 'string' && machineToken.length > 0) {
    await requireMachine(req, reply);
    return;
  }
  const token = bearerToken(req);
  if (!token) {
    await reply.code(401).send({ error: 'unauthorized' });
    return;
  }
  const submitter = await resolveSubmitCredential(token);
  if (!submitter) {
    await reply.code(401).send({ error: 'unauthorized' });
    return;
  }
  req.account = {
    id: submitter.accountId,
    username: submitter.username,
    displayName: submitter.displayName,
    role: submitter.role,
  };
}

/**
 * 插件市场提交通道：仅 Bearer + extension:submit 短期凭据（全员可提交，实名归因
 * 落 submittedBy）；与 preset 机器/白名单双通道（requireMachineOrSubmitter）并存、scope 隔离。
 * @param req 请求（成功时注入 req.account）
 * @param reply 用于回写 401
 */
export async function requireExtensionSubmitter(
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const token = bearerToken(req);
  if (!token) {
    await reply.code(401).send({ error: 'unauthorized' });
    return;
  }
  const submitter = await resolveSubmitCredential(token, EXTENSION_SUBMIT_SCOPE);
  if (!submitter) {
    await reply.code(401).send({ error: 'unauthorized' });
    return;
  }
  req.account = {
    id: submitter.accountId,
    username: submitter.username,
    displayName: submitter.displayName,
    role: submitter.role,
  };
}
