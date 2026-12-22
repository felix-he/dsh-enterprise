/**
 * @file 云 home 企业套件落盘
 * @desc 装配包 enterprise 树实目录写入 home；产出 suite insert 声明，不写 junction。
 * @author felix-he
 */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { EnterpriseSuiteInsertDecl } from '../desktop/enterprise-sync-snapshot.js';
import { assertDesktopPackageIdentity, desktopPackageName } from '../desktop/plugin-identity.js';
import { suiteInsertDeclFromPluginDir } from '../patch/patch-entry.js';
import { webProfileEnterpriseLink } from './profile-link.js';
import { ensureWebProfile } from './web-profile-ensure.js';

const ENTERPRISE_PUBLISH = 'enterprise-publish';

export interface CloudEnterpriseMountResult {
  pluginNames: string[];
  hasEnterprisePublish: boolean;
  suiteInserts: EnterpriseSuiteInsertDecl[];
  loadNames: string[];
}

const listSuitePlugins = (artifactRoot: string): string[] => {
  const pluginsDir = join(artifactRoot, 'enterprise', 'plugins');
  if (!existsSync(pluginsDir)) return [];
  return readdirSync(pluginsDir).filter((name) =>
    existsSync(join(pluginsDir, name, 'package.json')),
  );
};

const hasEnterprisePublishPreset = (artifactRoot: string): boolean =>
  existsSync(join(artifactRoot, 'enterprise', 'presets', ENTERPRISE_PUBLISH, 'package.json'));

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
 * 将已解包装配包中的企业套件写入 home（enterprise 实目录 + web profile link 依赖）
 */
export function mountCloudHomeEnterprise(
  homeDir: string,
  artifactRoot: string,
): CloudEnterpriseMountResult {
  const enterpriseDir = join(artifactRoot, 'enterprise');
  if (!existsSync(enterpriseDir)) {
    throw new Error('装配包内容不完整，请联系管理员。');
  }

  const pluginNames = listSuitePlugins(artifactRoot);
  const hasPublish = hasEnterprisePublishPreset(artifactRoot);

  for (const name of pluginNames) {
    assertDesktopPackageIdentity(join(artifactRoot, 'enterprise', 'plugins', name), name);
  }
  if (hasPublish) {
    assertDesktopPackageIdentity(
      join(artifactRoot, 'enterprise', 'presets', ENTERPRISE_PUBLISH),
      ENTERPRISE_PUBLISH,
    );
  }

  for (const name of pluginNames) {
    replaceDir(
      join(artifactRoot, 'enterprise', 'plugins', name),
      join(homeDir, 'enterprise', 'plugins', name),
    );
  }
  if (hasPublish) {
    replaceDir(
      join(artifactRoot, 'enterprise', 'presets', ENTERPRISE_PUBLISH),
      join(homeDir, 'enterprise', 'presets', ENTERPRISE_PUBLISH),
    );
  }

  const dependencies: Record<string, string> = {};
  const loadNames: string[] = [];
  for (const name of pluginNames) {
    const loadName = desktopPackageName(name);
    loadNames.push(loadName);
    dependencies[loadName] = webProfileEnterpriseLink('plugins', name);
  }
  if (hasPublish) {
    const loadName = desktopPackageName(ENTERPRISE_PUBLISH);
    loadNames.push(loadName);
    dependencies[loadName] = webProfileEnterpriseLink('presets', ENTERPRISE_PUBLISH);
  }

  ensureWebProfile(join(homeDir, 'profiles', 'web'), {
    dependencies,
    bundles: hasPublish ? [desktopPackageName(ENTERPRISE_PUBLISH)] : [],
  });

  const suiteInserts: EnterpriseSuiteInsertDecl[] = pluginNames.map((name) =>
    suiteInsertDeclFromPluginDir(
      name,
      readPackageVersion(join(homeDir, 'enterprise', 'plugins', name)),
    ),
  );

  return {
    pluginNames,
    hasEnterprisePublish: hasPublish,
    suiteInserts,
    loadNames,
  };
}
