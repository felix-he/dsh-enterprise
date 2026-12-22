/**
 * @file 预设提供商目录持久化
 * @desc 一行一个提供商，按更新时间倒序。provider_id 唯一，与内部 uuid 分开。
 * @author felix-he
 */
import { desc, eq } from 'drizzle-orm';
import { uuidv7 } from '@dsh-enterprise/shared';
import { db } from '../db/index.js';
import { providerCatalog } from '../db/schema.js';
import type { CatalogEndpoint, CatalogProviderInput, CatalogProviderRow } from './types.js';

interface CatalogRecord {
  id: string;
  providerId: string;
  displayName: string;
  endpoints: unknown;
  updatedAt: Date;
}

function toRow(record: CatalogRecord): CatalogProviderRow {
  return {
    id: record.id,
    providerId: record.providerId,
    displayName: record.displayName,
    endpoints: record.endpoints as CatalogEndpoint[],
    updatedAt: record.updatedAt.toISOString(),
  };
}

/** 全部提供商，更新时间倒序 */
export async function listProviderCatalog(): Promise<CatalogProviderRow[]> {
  const rows = await db
    .select({
      id: providerCatalog.id,
      providerId: providerCatalog.providerId,
      displayName: providerCatalog.displayName,
      endpoints: providerCatalog.endpoints,
      updatedAt: providerCatalog.updatedAt,
    })
    .from(providerCatalog)
    .orderBy(desc(providerCatalog.updatedAt));
  return rows.map(toRow);
}

/** 页面 id 是否已被其他行占用 */
export async function providerIdTaken(providerId: string, exceptId?: string): Promise<boolean> {
  const rows = await db
    .select({ id: providerCatalog.id })
    .from(providerCatalog)
    .where(eq(providerCatalog.providerId, providerId));
  return rows.some((row) => row.id !== exceptId);
}

/** 新增一行 */
export async function insertProviderCatalog(
  input: CatalogProviderInput,
): Promise<CatalogProviderRow> {
  const now = new Date();
  const id = uuidv7();
  await db.insert(providerCatalog).values({
    id,
    providerId: input.providerId,
    displayName: input.displayName,
    endpoints: input.endpoints,
    createdAt: now,
    updatedAt: now,
  });
  return { id, ...input, updatedAt: now.toISOString() };
}

/** 按内部 id 更新。不存在返回 null */
export async function updateProviderCatalog(
  id: string,
  input: CatalogProviderInput,
): Promise<CatalogProviderRow | null> {
  const now = new Date();
  const rows = await db
    .update(providerCatalog)
    .set({
      providerId: input.providerId,
      displayName: input.displayName,
      endpoints: input.endpoints,
      updatedAt: now,
    })
    .where(eq(providerCatalog.id, id))
    .returning({ id: providerCatalog.id });
  if (!rows[0]) return null;
  return { id, ...input, updatedAt: now.toISOString() };
}

/** 按内部 id 删除。不存在返回 false */
export async function deleteProviderCatalog(id: string): Promise<boolean> {
  const rows = await db
    .delete(providerCatalog)
    .where(eq(providerCatalog.id, id))
    .returning({ id: providerCatalog.id });
  return rows.length > 0;
}
