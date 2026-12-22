/**
 * @file 运维装载
 * @desc 源目录 → DATA_DIR/vaults/<vaultId> 过滤复制（staging；仅新库目录；无 API 依赖）；
 *   通道分工：本模块只做文件复制，注册/索引刷新走 admin API。
 * @author felix-he
 */
import { copyFile, mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { VAULT_ID_RE, vaultDir, vaultRoot } from './store.js';
import { assertVaultDirAbsent, VAULT_ALREADY_EXISTS } from './vault-bootstrap.js';

export { VAULT_ALREADY_EXISTS };

// 装载过滤规则（v1 固定）：Obsidian 工作区配置 / 模板 / 原始材料（源 PDF-PPTX 原件）
export const EXCLUDED_DIRS = ['.obsidian', 'templates', '原始材料'];
export const EXCLUDED_FILES = ['.gitignore'];

export interface LoadResult {
  vaultId: string;
  mdCount: number;
  assetCount: number;
  excluded: string[];
}

/**
 * 过滤复制 vault：深度遍历源目录（排除 EXCLUDED_DIRS/隐藏目录/EXCLUDED_FILES），
 * staging 落盘后原子替换目标
 * @param sourceDir 管理员侧源目录
 * @param vaultId vault 业务键
 * @returns md/asset 计数与排除清单
 * @throws 源目录不存在 / vaultId 非法 / 无 markdown 文件（不产生半装载状态）
 */
export async function copyVault(sourceDir: string, vaultId: string): Promise<LoadResult> {
  const src = await stat(sourceDir).catch(() => null);
  if (!src || !src.isDirectory()) {
    throw new Error(`source directory not found: ${sourceDir}`);
  }
  if (!VAULT_ID_RE.test(vaultId)) {
    throw new Error(`invalid vaultId: ${vaultId}`);
  }
  await assertVaultDirAbsent(vaultId);

  const root = vaultRoot();
  await mkdir(root, { recursive: true });
  // staging 以 '.' 前缀隐藏（扫描天然跳过）；上次失败残留先清理
  const staging = join(root, `.staging-${vaultId}`);
  await rm(staging, { recursive: true, force: true });

  let mdCount = 0;
  let assetCount = 0;
  const excluded: string[] = [];

  // 深度遍历过滤复制；目录仅在含文件时按需创建（空目录不复制），相对结构以 posix '/' 记账
  const walk = async (dir: string, rel: string): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const relPath = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        // 排除目录（EXCLUDED_DIRS + 隐藏目录）整棵跳过并记入 excluded
        if (EXCLUDED_DIRS.includes(entry.name) || entry.name.startsWith('.')) {
          excluded.push(relPath);
          continue;
        }
        await walk(join(dir, entry.name), relPath);
      } else if (entry.isFile()) {
        if (EXCLUDED_FILES.includes(entry.name)) continue;
        const target = join(staging, ...relPath.split('/'));
        await mkdir(dirname(target), { recursive: true });
        await copyFile(join(dir, entry.name), target);
        if (entry.name.toLowerCase().endsWith('.md')) mdCount++;
        else assetCount++;
      }
    }
  };

  try {
    await walk(sourceDir, '');
  } catch (err) {
    await rm(staging, { recursive: true, force: true }); // 复制失败不留 staging 残留
    throw err;
  }

  // 无任何 .md → 报错退出，不产生半装载状态（装载契约场景）
  if (mdCount === 0) {
    await rm(staging, { recursive: true, force: true });
    throw new Error(`no markdown files found in: ${sourceDir}`);
  }

  // 初次整包：目标目录不存在时 staging 就位（已有目录在入口已拒绝再次整包上传）
  const dest = vaultDir(vaultId);
  await rename(staging, dest);

  return { vaultId, mdCount, assetCount, excluded: [...new Set(excluded)] };
}
