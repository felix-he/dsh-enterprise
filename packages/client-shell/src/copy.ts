/**
 * @file dsh-ent copy 命令
 * @desc 创建个人副本（从该专家最新 published 版本复制，零前置治理——不审核不审计）
 * @author felix-he
 */
import { createCopy } from './api.js';
import { loadConfig, loadSession } from './config.js';

/**
 * 创建个人副本并登记（本地物化交由 dsh-ent sync）
 * @param presetId 源专家 preset 的 ID
 */
export async function cmdCopy(presetId: string): Promise<void> {
  const cfg = loadConfig();
  const session = loadSession();
  if (!session) {
    console.error('未登录，请先执行 dsh-ent login。');
    process.exit(1);
  }
  try {
    const res = await createCopy(cfg, session, presetId);
    console.log(
      `副本已登记：${res.copyId}（源 ${res.sourcePresetId}@${res.sourceVersion}）。执行 dsh-ent sync 物化到本地。`,
    );
  } catch (err) {
    console.error(`副本创建失败：${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
