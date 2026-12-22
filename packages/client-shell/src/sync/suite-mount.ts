/**
 * @file 企业装配包同步挂载
 * @desc 按名称替换 enterprise/plugins 与 enterprise/presets/enterprise-publish；
 *   desktop link 依赖与 junction；patch insert 由 sync 统一 applyEnterpriseDesktopPatch 写入。
 * @author felix-he
 */
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  rmdirSync,
  symlinkSync,
  unlinkSync,
} from 'node:fs';
import { join } from 'node:path';
import {
  assertDesktopPackageIdentity,
  desktopPackageName,
  ensureDesktopProfile,
  suiteInsertDeclFromPluginDir,
  type EnterpriseSuiteInsertDecl,
} from '@dsh-enterprise/shared';

export interface SuiteMountResult {
  pluginNames: string[];
  hasEnterprisePublish: boolean;
  suiteInserts: EnterpriseSuiteInsertDecl[];
}

type MountedPackage = {
  kind: 'plugin' | 'enterprise-publish';
  name: string;
  sourceDir: string;
  targetDir: string;
};

const ENTERPRISE_PUBLISH = 'enterprise-publish';

const listSuitePlugins = (artifactRoot: string): string[] => {
  const pluginsDir = join(artifactRoot, 'enterprise', 'plugins');
  if (!existsSync(pluginsDir)) return [];
  return readdirSync(pluginsDir).filter((name) =>
    existsSync(join(pluginsDir, name, 'package.json')),
  );
};

const hasEnterprisePublishPreset = (artifactRoot: string): boolean =>
  existsSync(join(artifactRoot, 'enterprise', 'presets', ENTERPRISE_PUBLISH, 'package.json'));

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

const replaceDir = (sourceDir: string, targetDir: string): void => {
  if (existsSync(targetDir)) rmSync(targetDir, { recursive: true, force: true });
  mkdirSync(targetDir, { recursive: true });
  cpSync(sourceDir, targetDir, { recursive: true });
};

const readPackageVersion = (dir: string): string => {
  const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
    version?: string;
  };
  return typeof manifest.version === 'string' && manifest.version.trim() !== ''
    ? manifest.version
    : '0.0.0';
};

/**
 * 将已解包装配包中的企业套件挂到 home（可单测；不绑死 HOME_DIR）
 */
export function mountEnterpriseSuite(homeDir: string, artifactRoot: string): SuiteMountResult {
  const enterpriseDir = join(artifactRoot, 'enterprise');
  if (!existsSync(enterpriseDir)) {
    throw new Error('装配包内容不完整，请联系管理员。');
  }

  const pluginNames = listSuitePlugins(artifactRoot);
  const hasPublish = hasEnterprisePublishPreset(artifactRoot);

  const packages: MountedPackage[] = pluginNames.map((name) => ({
    kind: 'plugin',
    name,
    sourceDir: join(artifactRoot, 'enterprise', 'plugins', name),
    targetDir: join(homeDir, 'enterprise', 'plugins', name),
  }));
  if (hasPublish) {
    packages.push({
      kind: 'enterprise-publish',
      name: ENTERPRISE_PUBLISH,
      sourceDir: join(artifactRoot, 'enterprise', 'presets', ENTERPRISE_PUBLISH),
      targetDir: join(homeDir, 'enterprise', 'presets', ENTERPRISE_PUBLISH),
    });
  }

  for (const pkg of packages) {
    assertDesktopPackageIdentity(pkg.sourceDir, pkg.name);
  }

  for (const pkg of packages) {
    replaceDir(pkg.sourceDir, pkg.targetDir);
  }

  const webPresetsDir = join(homeDir, 'profiles', 'web', 'presets');
  const presetNamesToDrop = [...pluginNames, ...(hasPublish ? [ENTERPRISE_PUBLISH] : [])];
  for (const name of presetNamesToDrop) {
    const stale = join(webPresetsDir, name);
    if (existsSync(stale)) rmSync(stale, { recursive: true, force: true });
  }

  const dependencies: Record<string, string> = {};
  for (const name of pluginNames) {
    dependencies[desktopPackageName(name)] = `link:${join(homeDir, 'enterprise', 'plugins', name)}`;
  }
  if (hasPublish) {
    dependencies[desktopPackageName(ENTERPRISE_PUBLISH)] =
      `link:${join(homeDir, 'enterprise', 'presets', ENTERPRISE_PUBLISH)}`;
  }

  const bundles = hasPublish ? [desktopPackageName(ENTERPRISE_PUBLISH)] : [];

  const desktopDir = join(homeDir, 'profiles', 'desktop');
  ensureDesktopProfile(desktopDir, { dependencies, bundles });

  const junctionDir = join(desktopDir, 'node_modules', '@local');
  mkdirSync(junctionDir, { recursive: true });
  for (const pkg of packages) {
    const junctionPath = join(junctionDir, pkg.name);
    if (junctionEntryExists(junctionDir, pkg.name)) removeJunctionEntry(junctionPath);
    symlinkSync(pkg.targetDir, junctionPath, 'junction');
  }

  const suiteInserts: EnterpriseSuiteInsertDecl[] = pluginNames.map((name) =>
    suiteInsertDeclFromPluginDir(
      name,
      readPackageVersion(join(homeDir, 'enterprise', 'plugins', name)),
    ),
  );

  return { pluginNames, hasEnterprisePublish: hasPublish, suiteInserts };
}
