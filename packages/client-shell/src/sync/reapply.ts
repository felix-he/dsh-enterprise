/**
 * @file 企业桌面装配快照采集与写回
 * @desc ADR-013：快照 v2 存 trim 声明与 suiteInserts；写回走 applyEnterpriseDesktopPatch
 * @author felix-he
 */
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  readlinkSync,
  rmdirSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import {
  applyEnterpriseDesktopPatch,
  ensureDesktopProfile,
  type EnterpriseSuiteInsertDecl,
  type EnterpriseSyncSnapshotV2,
  ENTERPRISE_SYNC_SNAPSHOT_FORMAT,
  ENTERPRISE_SYNC_SNAPSHOT_SPEC_V1,
  ENTERPRISE_SYNC_SNAPSHOT_SPEC_V2,
  type TrimProfile,
  parsedTrimEntriesToProfilePatches,
  parseSuiteInsertBlock,
  parseTrimBlockEntries,
} from '@dsh-enterprise/shared';

export {
  ENTERPRISE_SYNC_SNAPSHOT_FORMAT,
  ENTERPRISE_SYNC_SNAPSHOT_SPEC_V1,
  ENTERPRISE_SYNC_SNAPSHOT_SPEC_V2,
} from '@dsh-enterprise/shared';

export type { EnterpriseSyncSnapshotV2 as EnterpriseSyncSnapshot } from '@dsh-enterprise/shared';

export type ReapplyEnterpriseSnapshotResult = { applied: true } | { applied: false };

const snapshotPath = (homeDir: string): string => join(homeDir, 'enterprise-sync-snapshot.json');

export interface CaptureEnterpriseSnapshotInput {
  trim: TrimProfile;
  suiteInserts: EnterpriseSuiteInsertDecl[];
  artifact?: EnterpriseSyncSnapshotV2['artifact'];
}

const junctionEntryExists = (parentDir: string, name: string): boolean => {
  try {
    return readdirSync(parentDir).includes(name);
  } catch {
    return false;
  }
};

const removeJunctionEntry = (path: string): void => {
  try {
    // posix 上目录符号链接不是目录，rmdir 会 ENOTDIR；junction/symlink 只卸占位
    if (lstatSync(path).isSymbolicLink()) {
      unlinkSync(path);
      return;
    }
    rmdirSync(path);
  } catch (err) {
    if ((err as { code?: string }).code !== 'ENOENT') throw err;
  }
};

const linkTargetFromDep = (linkValue: string): string | null => {
  if (!linkValue.startsWith('link:')) return null;
  const target = linkValue.slice('link:'.length).trim();
  return target === '' ? null : target;
};

const junctionDirNameFromPackage = (packageName: string): string | null => {
  const prefix = '@local/';
  if (!packageName.startsWith(prefix)) return null;
  const name = packageName.slice(prefix.length);
  return name === '' ? null : name;
};

const samePath = (a: string, b: string): boolean => {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return resolve(a) === resolve(b);
  }
};

/** junction 已指向预期目录（不重拆建，避免无 diff 启动时触盘） */
const junctionPointsTo = (junctionPath: string, targetDir: string): boolean => {
  if (!junctionEntryExists(dirname(junctionPath), basename(junctionPath))) return false;
  try {
    const link = readlinkSync(junctionPath);
    const resolved = resolve(dirname(junctionPath), link);
    return samePath(resolved, targetDir);
  } catch {
    return false;
  }
};

const localJunctionsMatchSnapshot = (
  desktopDir: string,
  dependencies: Record<string, string>,
): boolean => {
  const junctionParent = join(desktopDir, 'node_modules', '@local');
  if (!existsSync(junctionParent)) return false;
  for (const [packageName, linkValue] of Object.entries(dependencies)) {
    const dirName = junctionDirNameFromPackage(packageName);
    const targetDir = linkTargetFromDep(linkValue);
    if (!dirName || !targetDir || !existsSync(targetDir)) continue;
    const junctionPath = join(junctionParent, dirName);
    if (!junctionPointsTo(junctionPath, targetDir)) return false;
  }
  return true;
};

const captureDependenciesAndBundles = (
  pkgPath: string,
): Pick<EnterpriseSyncSnapshotV2, 'dependencies' | 'bundles'> => {
  const dependencies: Record<string, string> = {};
  const bundles: string[] = [];
  if (!existsSync(pkgPath)) return { dependencies, bundles };

  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as {
    dependencies?: Record<string, string>;
    dsh?: { profile?: { bundles?: string[] } };
  };

  for (const [key, value] of Object.entries(pkg.dependencies ?? {})) {
    if (key.startsWith('@local/') && typeof value === 'string' && value.startsWith('link:')) {
      dependencies[key] = value;
    }
  }
  for (const name of pkg.dsh?.profile?.bundles ?? []) {
    if (typeof name === 'string' && name.startsWith('@local/')) {
      bundles.push(name);
    }
  }
  return { dependencies, bundles };
};

const migrateV1Blocks = (
  blocks: Array<{ id: string; body: string }>,
): Pick<EnterpriseSyncSnapshotV2, 'trim' | 'suiteInserts'> => {
  let maxTrimVer = -1;
  let trimBody = '';
  const suiteInserts: EnterpriseSuiteInsertDecl[] = [];

  for (const block of blocks) {
    if (block.id.startsWith('trim:v')) {
      const ver = Number.parseInt(block.id.slice('trim:v'.length), 10);
      if (!Number.isNaN(ver) && ver >= maxTrimVer) {
        maxTrimVer = ver;
        trimBody = block.body;
      }
      continue;
    }
    if (block.id.startsWith('plugin:')) {
      const decl = parseSuiteInsertBlock(block.body);
      if (decl) {
        const verMatch = /^plugin:.+@(.+)$/.exec(block.id);
        suiteInserts.push({
          ...decl,
          packageVersion: verMatch?.[1] ?? decl.packageVersion,
        });
      }
    }
  }

  const entries = trimBody ? parseTrimBlockEntries(trimBody) : [];
  const patches = parsedTrimEntriesToProfilePatches(entries);
  const trim: TrimProfile = {
    version: maxTrimVer >= 0 ? maxTrimVer : 0,
    patches,
  };
  return { trim, suiteInserts };
};

const readSnapshotV2 = (homeDir: string): EnterpriseSyncSnapshotV2 | null => {
  const path = snapshotPath(homeDir);
  if (!existsSync(path)) return null;
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
    if (raw.format !== ENTERPRISE_SYNC_SNAPSHOT_FORMAT) return null;

    const specVersion = raw.specVersion;
    if (specVersion === ENTERPRISE_SYNC_SNAPSHOT_SPEC_V2) {
      const snap = raw as Partial<EnterpriseSyncSnapshotV2>;
      if (
        typeof snap.dependencies !== 'object' ||
        snap.dependencies === null ||
        Array.isArray(snap.dependencies) ||
        !Array.isArray(snap.bundles) ||
        !snap.trim ||
        typeof snap.trim !== 'object' ||
        !Array.isArray(snap.suiteInserts)
      ) {
        return null;
      }
      return snap as EnterpriseSyncSnapshotV2;
    }

    if (specVersion === ENTERPRISE_SYNC_SNAPSHOT_SPEC_V1) {
      const deps = raw.dependencies;
      const blockListRaw = raw.blocks;
      if (
        typeof deps !== 'object' ||
        deps === null ||
        Array.isArray(deps) ||
        !Array.isArray(raw.bundles) ||
        !Array.isArray(blockListRaw)
      ) {
        return null;
      }
      const blockList = blockListRaw as Array<{ id?: string; body?: string }>;
      for (const b of blockList) {
        if (typeof b?.id !== 'string' || typeof b?.body !== 'string') return null;
      }
      const migrated = migrateV1Blocks(blockList as Array<{ id: string; body: string }>);
      const v2: EnterpriseSyncSnapshotV2 = {
        format: ENTERPRISE_SYNC_SNAPSHOT_FORMAT,
        specVersion: ENTERPRISE_SYNC_SNAPSHOT_SPEC_V2,
        dependencies: deps as Record<string, string>,
        bundles: raw.bundles as string[],
        trim: migrated.trim,
        suiteInserts: migrated.suiteInserts,
      };
      writeFileSync(path, `${JSON.stringify(v2, null, 2)}\n`, 'utf8');
      return v2;
    }
    return null;
  } catch {
    return null;
  }
};

/**
 * 从 desktop profile 采集企业装配快照 v2
 */
export function captureEnterpriseSnapshot(
  homeDir: string,
  context: CaptureEnterpriseSnapshotInput,
): void {
  const desktopDir = join(homeDir, 'profiles', 'desktop');
  const pkgPath = join(desktopDir, 'package.json');
  const { dependencies, bundles } = captureDependenciesAndBundles(pkgPath);

  const snapshot: EnterpriseSyncSnapshotV2 = {
    format: ENTERPRISE_SYNC_SNAPSHOT_FORMAT,
    specVersion: ENTERPRISE_SYNC_SNAPSHOT_SPEC_V2,
    artifact: context.artifact,
    dependencies,
    bundles,
    trim: context.trim,
    suiteInserts: context.suiteInserts,
  };

  mkdirSync(homeDir, { recursive: true });
  writeFileSync(snapshotPath(homeDir), `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
}

const recreateLocalJunctions = (desktopDir: string, dependencies: Record<string, string>): void => {
  if (localJunctionsMatchSnapshot(desktopDir, dependencies)) return;

  const junctionParent = join(desktopDir, 'node_modules', '@local');
  mkdirSync(junctionParent, { recursive: true });

  for (const [packageName, linkValue] of Object.entries(dependencies)) {
    const dirName = junctionDirNameFromPackage(packageName);
    const targetDir = linkTargetFromDep(linkValue);
    if (!dirName || !targetDir || !existsSync(targetDir)) continue;

    const junctionPath = join(junctionParent, dirName);
    if (junctionPointsTo(junctionPath, targetDir)) continue;
    if (junctionEntryExists(junctionParent, dirName)) removeJunctionEntry(junctionPath);
    symlinkSync(targetDir, junctionPath, 'junction');
  }
};

export function reapplyEnterpriseSnapshot(homeDir: string): ReapplyEnterpriseSnapshotResult {
  const snapshot = readSnapshotV2(homeDir);
  if (!snapshot) return { applied: false };

  const desktopDir = join(homeDir, 'profiles', 'desktop');
  ensureDesktopProfile(desktopDir, {
    dependencies: snapshot.dependencies,
    bundles: snapshot.bundles,
  });

  const patchPath = join(desktopDir, 'cordis.patch.yml');
  applyEnterpriseDesktopPatch(patchPath, {
    trim: snapshot.trim,
    suiteInserts: snapshot.suiteInserts,
  });

  recreateLocalJunctions(desktopDir, snapshot.dependencies);
  return { applied: true };
}

export function requireEnterpriseSnapshotReapplied(homeDir: string): void {
  const reapply = reapplyEnterpriseSnapshot(homeDir);
  if (!reapply.applied) {
    throw new Error('请先同步企业装配包');
  }
}
