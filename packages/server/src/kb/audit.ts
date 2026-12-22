/**
 * @file KB 访问审计
 * @desc 审计行只记 hash/长度/关联 ID 口径，不复制正文；fail closed 语义由调用方落实：
 *   本模块写失败向上抛（先审计后下发纪律：内容下发以审计落库成功为前置）。
 * @author felix-he
 */
import { and, count, desc, eq, gte, lte } from 'drizzle-orm';
import { uuidv7 } from '@dsh-enterprise/shared';
import { db } from '../db/index.js';
import { accounts, kbAuditEvents } from '../db/schema.js';

export type KbAuditAction = 'list' | 'read' | 'search' | 'asset' | 'denied';

export interface AuditInput {
  accountId: string;
  kctId?: string | null;
  vaultId?: string | null;
  action: KbAuditAction;
  targetPath?: string | null;
  targetSha256?: string | null;
  targetBytes?: number | null;
  query?: string | null;
  sessionId?: string | null;
}

/**
 * 截断到列长（对齐 varchar(n)）；末位若落在代理对中间则再退一位（孤立代理项无法 UTF-8 编码入库）
 * @param value 原始值
 * @param max 最大长度
 * @returns 截断后的值
 */
function truncate(value: string, max: number): string {
  const s = value.slice(0, max);
  const last = s.charCodeAt(s.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? s.slice(0, -1) : s;
}

/**
 * 落一条访问审计行（可选字段缺省 null）
 * @param input 审计字段
 * @throws 写库失败向上抛（fail closed 由调用方落实）
 */
export async function recordAudit(input: AuditInput): Promise<void> {
  await db.insert(kbAuditEvents).values({
    id: uuidv7(),
    accountId: input.accountId,
    kctId: input.kctId ?? null,
    vaultId: input.vaultId ?? null,
    action: input.action,
    targetPath: input.targetPath != null ? truncate(input.targetPath, 512) : null,
    targetSha256: input.targetSha256 ?? null,
    targetBytes: input.targetBytes ?? null,
    query: input.query != null ? truncate(input.query, 256) : null,
    sessionId: input.sessionId != null ? truncate(input.sessionId, 128) : null,
  });
}

export interface AuditEventRow {
  id: string;
  occurredAt: Date;
  accountId: string;
  kctId: string | null;
  vaultId: string | null;
  action: KbAuditAction;
  targetPath: string | null;
  targetSha256: string | null;
  targetBytes: number | null;
  query: string | null;
  sessionId: string | null;
  // join accounts 取用户名（账号已删 → null；审计行不随账号删除而消失）
  username: string | null;
}

export interface AuditQueryFilter {
  accountId?: string;
  vaultId?: string;
  action?: KbAuditAction;
  from?: Date;
  to?: Date;
}

/**
 * admin 审计查询：条件 and 组合、occurredAt 倒序、分页（total 另查 count(*)）
 * @param filter 过滤条件
 * @param limit 页大小
 * @param offset 页偏移
 * @returns 行集与总数
 */
export async function queryAudit(
  filter: AuditQueryFilter,
  limit: number,
  offset: number,
): Promise<{ rows: AuditEventRow[]; total: number }> {
  const conds = [];
  if (filter.accountId != null) conds.push(eq(kbAuditEvents.accountId, filter.accountId));
  if (filter.vaultId != null) conds.push(eq(kbAuditEvents.vaultId, filter.vaultId));
  if (filter.action != null) conds.push(eq(kbAuditEvents.action, filter.action));
  if (filter.from != null) conds.push(gte(kbAuditEvents.occurredAt, filter.from));
  if (filter.to != null) conds.push(lte(kbAuditEvents.occurredAt, filter.to));
  const where = conds.length > 0 ? and(...conds) : undefined;

  const rows = await db
    .select({
      id: kbAuditEvents.id,
      occurredAt: kbAuditEvents.occurredAt,
      accountId: kbAuditEvents.accountId,
      kctId: kbAuditEvents.kctId,
      vaultId: kbAuditEvents.vaultId,
      action: kbAuditEvents.action,
      targetPath: kbAuditEvents.targetPath,
      targetSha256: kbAuditEvents.targetSha256,
      targetBytes: kbAuditEvents.targetBytes,
      query: kbAuditEvents.query,
      sessionId: kbAuditEvents.sessionId,
      username: accounts.username,
    })
    .from(kbAuditEvents)
    .leftJoin(accounts, eq(kbAuditEvents.accountId, accounts.id))
    .where(where)
    .orderBy(desc(kbAuditEvents.occurredAt))
    .limit(limit)
    .offset(offset);

  const totalRows = await db.select({ total: count() }).from(kbAuditEvents).where(where);
  return { rows, total: totalRows[0]?.total ?? 0 };
}
