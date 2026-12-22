/**
 * @file KCT 用户面路由共享守卫
 * @desc requireKct、授权比对与 fail-closed 审计封装。
 * @author felix-he
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { recordAudit, type AuditInput } from './audit.js';
import { resolveKct } from './credentials.js';

declare module 'fastify' {
  interface FastifyRequest {
    kct?: {
      kctId: string;
      accountId: string;
      vaults: { vaultId: string; displayName: string; canWrite: boolean }[];
    };
  }
}

export type Kct = NonNullable<FastifyRequest['kct']>;

export async function requireKct(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const header = req.headers.authorization;
  const token = header?.startsWith('Bearer ') ? header.slice('Bearer '.length) : null;
  const kct = token ? await resolveKct(token) : null;
  if (!kct) {
    await reply.code(401).send({ error: 'unauthorized' });
    return;
  }
  req.kct = kct;
}

export function isAllowed(kct: Kct, vaultId: string): boolean {
  return kct.vaults.some((v) => v.vaultId === vaultId);
}

export function sessionIdOf(req: FastifyRequest): string | null {
  const sid =
    typeof req.headers['x-dsh-session-id'] === 'string'
      ? req.headers['x-dsh-session-id'].trim().slice(0, 128)
      : null;
  return sid ? sid : null;
}

export async function auditGuarded(reply: FastifyReply, input: AuditInput): Promise<boolean> {
  try {
    await recordAudit(input);
    return true;
  } catch {
    await reply.code(503).send({ error: 'audit_unavailable' });
    return false;
  }
}

export async function denyVault(
  req: FastifyRequest,
  reply: FastifyReply,
  vaultId: string,
  targetPath: string | null,
): Promise<void> {
  const kct = req.kct!;
  const ok = await auditGuarded(reply, {
    accountId: kct.accountId,
    kctId: kct.kctId,
    vaultId,
    action: 'denied',
    targetPath,
    sessionId: sessionIdOf(req),
  });
  if (!ok) return;
  await reply.code(403).send({ error: 'vault_not_authorized' });
}
