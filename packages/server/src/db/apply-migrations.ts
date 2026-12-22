/**
 * @file 数据库迁移
 * @desc 按文件名顺序执行 drizzle 目录里的 SQL，并在 settings 表登记。
 *   0000/0001 在已有 accounts 的库上只补登记，避免重放历史脚本。
 *   SQL 目录相对本文件：src 与 dist 同级深度，编译后路径不变。
 * @author felix-he
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { db } from './index.js';
import { settings } from './schema.js';

const migrationsDir = fileURLToPath(new URL('../../drizzle', import.meta.url));

/** 幂等应用尚未登记的迁移 */
export async function applyMigrations(): Promise<void> {
  const files = readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const reg = await db.execute<{ accounts_exists: boolean; settings_exists: boolean }>(
    "SELECT to_regclass('public.accounts') IS NOT NULL AS accounts_exists, to_regclass('public.settings') IS NOT NULL AS settings_exists",
  );
  const accountsExists = reg.rows[0]?.accounts_exists === true;
  let settingsExists = reg.rows[0]?.settings_exists === true;

  const applied = new Set<string>();
  if (settingsExists) {
    const rows = await db.select({ key: settings.key }).from(settings);
    for (const r of rows) applied.add(r.key.replace(/^migration:/, ''));
  }

  const pending: { key: string; value: string }[] = [];

  for (const f of files) {
    if (applied.has(f)) continue;
    if (accountsExists && /^(0000|0001)_/.test(f)) {
      if (settingsExists) {
        await db
          .insert(settings)
          .values({ key: `migration:${f}`, value: 'bootstrap' })
          .onConflictDoNothing();
      }
      continue;
    }
    await db.execute(readFileSync(join(migrationsDir, f), 'utf8'));
    const marker = { key: `migration:${f}`, value: new Date().toISOString() };
    if (settingsExists) {
      await db.insert(settings).values(marker).onConflictDoNothing();
      continue;
    }
    pending.push(marker);
    const s = await db.execute<{ settings_exists: boolean }>(
      "SELECT to_regclass('public.settings') IS NOT NULL AS settings_exists",
    );
    if (s.rows[0]?.settings_exists === true) {
      settingsExists = true;
      await db.insert(settings).values(pending).onConflictDoNothing();
      pending.length = 0;
    }
  }
  if (pending.length > 0) {
    throw new Error(`settings 表未创建，迁移标记无法登记：${pending.map((p) => p.key).join(', ')}`);
  }
}
