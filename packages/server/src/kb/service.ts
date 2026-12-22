/**
 * @file vault 注册与索引编排
 * @desc 文件扫描 + 内存索引重建 + kb_vaults 统计回写（DB 与文件协同）；
 *   路由层错误约定：Error('vault_not_loaded') → 400；Error('vault_not_registered') → 404。
 * @author felix-he
 */
import { rm, stat } from 'node:fs/promises';
import { desc, eq } from 'drizzle-orm';
import { uuidv7 } from '@dsh-enterprise/shared';
import { db } from '../db/index.js';
import { kbGrants, kbVaults } from '../db/schema.js';
import { scanVault } from './scanner.js';
import { kbIndexes } from './search-index.js';
import { vaultDir } from './store.js';

export interface VaultStats {
  vaultId: string;
  displayName: string;
  docCount: number;
  assetCount: number;
  indexedAt: Date | null; // null = 已注册未装载
  createdAt: Date;
  updatedAt: Date;
}

type VaultRow = typeof kbVaults.$inferSelect;

function toStats(row: VaultRow): VaultStats {
  return {
    vaultId: row.vaultId,
    displayName: row.displayName,
    docCount: row.docCount,
    assetCount: row.assetCount,
    indexedAt: row.indexedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * 目录存在性检查（vaultId 非法 → vaultDir 抛 KbPathError，路由层转 400）
 * @param vaultId vault 业务键
 * @throws Error vault_not_loaded（路由层转 400）
 */
async function assertDirLoaded(vaultId: string): Promise<void> {
  const st = await stat(vaultDir(vaultId)).catch(() => null);
  if (!st || !st.isDirectory()) throw new Error('vault_not_loaded');
}

/**
 * 扫描 → 内存索引重建（docs + tree 注入）→ 统计
 * @param vaultId vault 业务键
 * @returns doc/asset 计数
 */
async function reindex(vaultId: string): Promise<{ docCount: number; assetCount: number }> {
  const result = await scanVault(vaultId);
  kbIndexes.rebuild(vaultId, result.docs);
  kbIndexes.setTree(vaultId, result.tree);
  return { docCount: result.docs.length, assetCount: result.assets.length };
}

/**
 * 注册（admin 首次装载索引）：目录必须已就位（kb-load 先行）；已注册 = 幂等更新 displayName
 * @param vaultId vault 业务键
 * @param displayName 展示名
 * @returns 统计行
 * @throws Error vault_not_loaded
 */
export async function registerVault(vaultId: string, displayName: string): Promise<VaultStats> {
  await assertDirLoaded(vaultId);
  const { docCount, assetCount } = await reindex(vaultId);
  const now = new Date();
  const rows = await db
    .insert(kbVaults)
    .values({
      id: uuidv7(),
      vaultId,
      displayName,
      docCount,
      assetCount,
      indexedAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: kbVaults.vaultId,
      set: { displayName, docCount, assetCount, indexedAt: now, updatedAt: now },
    })
    .returning();
  return toStats(rows[0]!);
}

/**
 * 刷新（admin 重扫重建索引 + 统计回写）
 * @param vaultId vault 业务键
 * @returns 统计行
 * @throws Error vault_not_registered（路由层 404）/ vault_not_loaded
 */
export async function refreshVault(vaultId: string): Promise<VaultStats> {
  const existing = await db.select().from(kbVaults).where(eq(kbVaults.vaultId, vaultId)).limit(1);
  if (!existing[0]) throw new Error('vault_not_registered');
  await assertDirLoaded(vaultId);
  const { docCount, assetCount } = await reindex(vaultId);
  const now = new Date();
  const rows = await db
    .update(kbVaults)
    .set({ docCount, assetCount, indexedAt: now, updatedAt: now })
    .where(eq(kbVaults.vaultId, vaultId))
    .returning();
  return toStats(rows[0]!);
}

export async function listVaults(): Promise<VaultStats[]> {
  const rows = await db.select().from(kbVaults).orderBy(desc(kbVaults.updatedAt));
  return rows.map(toStats);
}

export async function getVault(vaultId: string): Promise<VaultStats | null> {
  const rows = await db.select().from(kbVaults).where(eq(kbVaults.vaultId, vaultId)).limit(1);
  return rows[0] ? toStats(rows[0]) : null;
}

/**
 * 注销（admin 下架）：DB 事务内清空该 vault 全部 grants → 删 kb_vaults 行（grants 有 FK 约束须先删）；
 * 随后卸载内存索引 + 移除物理目录。目录移除失败不回滚 DB（数据真身在管理员侧 Obsidian 库，无丢失风险）
 * → warning 呈现请管理员手动清理
 * @param vaultId vault 业务键
 * @returns 目录移除失败时携带 warning
 * @throws Error vault_not_registered
 */
export async function unregisterVault(vaultId: string): Promise<{ warning?: string }> {
  const existing = await getVault(vaultId);
  if (!existing) throw new Error('vault_not_registered');
  await db.transaction(async (tx) => {
    await tx.delete(kbGrants).where(eq(kbGrants.vaultId, vaultId));
    await tx.delete(kbVaults).where(eq(kbVaults.vaultId, vaultId));
  });
  kbIndexes.remove(vaultId);
  try {
    await rm(vaultDir(vaultId), { recursive: true, force: true });
  } catch (err) {
    const reason = (err as NodeJS.ErrnoException).code ?? (err as Error).message;
    return { warning: `vault 目录移除失败（${reason}），请手动清理: ${vaultDir(vaultId)}` };
  }
  return {};
}

/**
 * 服务端启动装载：对 kb_vaults 全部已注册 vault 自动重建内存索引；
 * 目录缺失 warn 跳过（不阻塞启动，对齐 app.ts console dist warn 风格）；无行 no-op
 */
/**
 * 按篇写后全量 reindex（内存 FlexSearch rebuild + tree + docCount/assetCount）
 * @param vaultId vault 业务键
 * @throws Error vault_not_registered / vault_not_loaded
 */
export async function syncVaultAfterArticleMutation(vaultId: string): Promise<void> {
  const existing = await db.select().from(kbVaults).where(eq(kbVaults.vaultId, vaultId)).limit(1);
  if (!existing[0]) throw new Error('vault_not_registered');
  await assertDirLoaded(vaultId);
  const result = await scanVault(vaultId);
  kbIndexes.rebuild(vaultId, result.docs);
  kbIndexes.setTree(vaultId, result.tree);
  const now = new Date();
  await db
    .update(kbVaults)
    .set({
      docCount: result.docs.length,
      assetCount: result.assets.length,
      indexedAt: now,
      updatedAt: now,
    })
    .where(eq(kbVaults.vaultId, vaultId));
}

export async function ensureIndexesLoaded(): Promise<void> {
  const rows = await db.select().from(kbVaults);
  for (const row of rows) {
    const st = await stat(vaultDir(row.vaultId)).catch(() => null);
    if (!st || !st.isDirectory()) {
      console.warn(`[kb] vault 目录缺失，跳过索引装载: ${row.vaultId}`);
      continue;
    }
    await reindex(row.vaultId);
  }
}
