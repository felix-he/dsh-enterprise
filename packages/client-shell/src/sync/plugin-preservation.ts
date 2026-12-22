/**
 * @file 第三方插件持久化（sync 备份/恢复）
 * @desc sync 对 profiles 的整目录替换会把桌面 profile node_modules 下的第三方插件（市场
 *   安装与用户经官方通道自装同遭——发行物 desktop 模板不含 node_modules）连带抹掉；本模块
 *   在替换前把第三方现场备份至 home 根的 .plugin-backup/（sync 替换面外的点状目录），
 *   发行物物化与 @local 重注册完成后恢复——市场插件在每次企业内容更新后存活的机制面。
 *   备份面 = node_modules 全量非 @local 条目（含 .pnpm/.bin/.modules.yaml 等 pnpm 状态面，
 *   官方通道安装实证写入——排除会破坏后续 pnpm 事务的状态一致性）+ package.json 的第三方
 *   依赖行与 dsh.profile.bundles 第三方条目（官方通道对两者均写入）+ pnpm-lock.yaml。
 *   @local 排除：junction 由发行物 @local 重注册重建。恢复合并规则 = 模板行与 @local 行
 *   （重注册结果）权威，第三方行/项仅在缺席时回填（同名冲突丢弃备份值）；依赖行的
 *   file:<tar 绝对路径> 指向 home 根 .market-cache 暂存（同样在替换面外，天然存活）。
 *   失败窗闭合：备份在 home 根，sync 中途失败时幸存；下次 sync 备份步以 node_modules
 *   现场为准（无现场即保留幸存备份不清空）、恢复步以备份存在为准——自动收敛无需人工介入。
 *   恢复全链成功后删除备份目录（移空即删；同名冲突跳过的残留属发行物权威下的陈旧物）。
 * @author felix-he
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { moveDir } from '@dsh-enterprise/shared';

// 备份目录（home 根点状目录——sync 替换面外）
const BACKUP_DIR = '.plugin-backup';

// 备份状态：第三方依赖行（key → 原样 specifier，含 file: 绝对路径形态）与 bundles 第三方条目
interface BackupState {
  dependencies: Record<string, string>;
  bundles: string[];
}

// 从 package.json 捕获第三方状态：@local 前缀排除（发行物重注册面）；bundles 另排除
// @deepseek-ai 官方域（模板行——企业裁剪面演进时不应被旧现场回填，恢复的「缺席才回填」
// 规则只服务第三方行）。依赖行捕获无官方域污染（模板 dependencies 恒空，官方插件不走 profile 依赖）
function captureThirdPartyState(pkgJsonPath: string): BackupState | null {
  let pkg: {
    dependencies?: Record<string, string>;
    dsh?: { profile?: { bundles?: string[] } };
  };
  try {
    pkg = JSON.parse(readFileSync(pkgJsonPath, 'utf8'));
  } catch {
    return null; // 无 package.json 或不可解析 → 视为无可保全状态（发行物模板态为常态底线）
  }
  const dependencies: Record<string, string> = {};
  for (const [name, spec] of Object.entries(pkg.dependencies ?? {})) {
    if (name.startsWith('@local/')) continue;
    dependencies[name] = spec;
  }
  const bundles = (pkg.dsh?.profile?.bundles ?? []).filter(
    (b) => !b.startsWith('@local/') && !b.startsWith('@deepseek-ai/'),
  );
  return { dependencies, bundles };
}

/**
 * 备份第三方插件现场（profiles 整目录替换前调用）。
 * 无 node_modules（未装第三方插件的常态）时不触碰既有备份——上次 sync 中断的幸存备份
 * 保持原样供本次恢复步消费（失败窗闭合语义）。
 * @param homeDir 企业 home 根（备份落点）
 * @param homeProfiles 企业 home 的 profiles 目录（即将被整目录替换）
 */
export async function backupThirdPartyPlugins(
  homeDir: string,
  homeProfiles: string,
): Promise<void> {
  const nodeModules = join(homeProfiles, 'desktop', 'node_modules');
  if (!existsSync(nodeModules)) return;

  const backupDir = join(homeDir, BACKUP_DIR);
  const packagesDir = join(backupDir, 'packages');
  // 现场为准：本次备份整体重建（幸存备份仅在无现场时保留）
  rmSync(backupDir, { recursive: true, force: true });
  mkdirSync(packagesDir, { recursive: true });

  for (const entry of readdirSync(nodeModules)) {
    if (entry === '@local') continue; // junction：发行物 @local 重注册重建，不属备份面
    await moveDir(join(nodeModules, entry), join(packagesDir, entry));
  }
  const pkgJsonPath = join(homeProfiles, 'desktop', 'package.json');
  const state = captureThirdPartyState(pkgJsonPath);
  if (state !== null) {
    writeFileSync(join(backupDir, 'state.json'), `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  }
  const lockfile = join(homeProfiles, 'desktop', 'pnpm-lock.yaml');
  if (existsSync(lockfile)) await moveDir(lockfile, join(backupDir, 'pnpm-lock.yaml'));
}

/**
 * 恢复第三方插件现场（发行物物化与 @local 重注册完成后调用）。
 * 恢复序 = 实体与 lockfile 回位（同名冲突跳过——发行物权威）→ package.json 依赖行与
 * bundles 条目合并（模板与 @local 重注册权威，第三方缺席才回填）→ 备份目录删除（全链
 * 成功后；中途异常时备份保持原样，下次 sync 自动重放收敛）。
 * @param homeDir 企业 home 根（备份落点）
 * @param homeProfiles 企业 home 的 profiles 目录（发行物已物化）
 */
export async function restoreThirdPartyPlugins(
  homeDir: string,
  homeProfiles: string,
): Promise<void> {
  const backupDir = join(homeDir, BACKUP_DIR);
  if (!existsSync(backupDir)) return; // 无备份（未装第三方插件的常态）

  const desktopDir = join(homeProfiles, 'desktop');
  const nodeModules = join(desktopDir, 'node_modules');
  mkdirSync(nodeModules, { recursive: true });

  const packagesDir = join(backupDir, 'packages');
  if (existsSync(packagesDir)) {
    for (const entry of readdirSync(packagesDir)) {
      const target = join(nodeModules, entry);
      if (existsSync(target)) continue; // 发行物权威：同名冲突跳过备份值
      await moveDir(join(packagesDir, entry), target);
    }
  }
  const backupLockfile = join(backupDir, 'pnpm-lock.yaml');
  if (existsSync(backupLockfile) && !existsSync(join(desktopDir, 'pnpm-lock.yaml'))) {
    await moveDir(backupLockfile, join(desktopDir, 'pnpm-lock.yaml'));
  }

  const stateFile = join(backupDir, 'state.json');
  const pkgJsonPath = join(desktopDir, 'package.json');
  if (existsSync(stateFile) && existsSync(pkgJsonPath)) {
    const state = JSON.parse(readFileSync(stateFile, 'utf8')) as BackupState;
    const pkg = JSON.parse(readFileSync(pkgJsonPath, 'utf8')) as {
      dependencies?: Record<string, string>;
      dsh?: { profile?: { bundles?: string[] } };
    };
    pkg.dependencies ??= {};
    for (const [name, spec] of Object.entries(state.dependencies ?? {})) {
      if (!(name in pkg.dependencies)) pkg.dependencies[name] = spec; // 模板/重注册权威，缺席才回填
    }
    pkg.dsh ??= { profile: { bundles: [] } };
    pkg.dsh.profile ??= { bundles: [] };
    pkg.dsh.profile.bundles ??= [];
    for (const name of state.bundles ?? []) {
      if (!pkg.dsh.profile.bundles.includes(name)) pkg.dsh.profile.bundles.push(name);
    }
    writeFileSync(pkgJsonPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
  }

  // 全链成功后删除备份（移空即删；冲突跳过的残留属发行物权威下的陈旧物）
  rmSync(backupDir, { recursive: true, force: true });
}
