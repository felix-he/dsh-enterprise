// 运维装载 CLI（最小实现）：源目录 → DATA_DIR/vaults/<vaultId> 过滤复制，无 API 依赖
// 注册 / 索引刷新走 admin API（POST /api/kb/admin/vaults、POST .../refresh），本脚本只管文件
// 用法：pnpm --filter @dsh-enterprise/server exec tsx scripts/kb-load.ts <sourceDir> [vaultId]
// vaultId 缺省 = sourceDir basename，须匹配 /^[a-z0-9][a-z0-9-_]{0,63}$/，否则报错退出
import '../src/env.js';
import { basename, resolve } from 'node:path';
import { copyVault, VAULT_ALREADY_EXISTS } from '../src/kb/loader.js';
import { VAULT_ID_RE, vaultDir } from '../src/kb/store.js';
import { assertVaultAbsentForBootstrap } from '../src/kb/vault-bootstrap.js';

const [sourceDir, vaultIdArg] = process.argv.slice(2) as [string | undefined, string | undefined];

if (!sourceDir) {
  console.error('用法: pnpm --filter @dsh-enterprise/server exec tsx scripts/kb-load.ts <sourceDir> [vaultId]');
  process.exitCode = 1;
} else {
  const vaultId = vaultIdArg ?? basename(resolve(sourceDir));
  if (!VAULT_ID_RE.test(vaultId)) {
    console.error(
      `非法 vaultId "${vaultId}"：须匹配 ${VAULT_ID_RE.source}（小写字母或数字开头，仅含小写字母/数字/-/_，长度 1-64）`,
    );
    process.exitCode = 1;
  } else {
    try {
      await assertVaultAbsentForBootstrap(vaultId);
      const result = await copyVault(sourceDir, vaultId);
      console.log(`装载完成 vaultId=${result.vaultId}`);
      console.log(`  markdown: ${result.mdCount} 篇`);
      console.log(`  附件: ${result.assetCount} 个`);
      console.log(`  排除目录: ${result.excluded.length > 0 ? result.excluded.join(', ') : '（无）'}`);
      console.log(`  目标路径: ${vaultDir(vaultId)}`);
    } catch (err) {
      if (err instanceof Error && err.message === VAULT_ALREADY_EXISTS) {
        console.error(`装载拒绝: vaultId=${vaultId} 已存在（已注册或目录已就位），不再整包替换`);
      } else {
        console.error(`装载失败: ${err instanceof Error ? err.message : String(err)}`);
      }
      process.exitCode = 1;
    }
  }
}
