/**
 * @file 官方 web profile 补文件
 * @desc 缺失时写官方空 web profile：合并企业 link 依赖与 bundle；不建 node_modules junction。
 * @author felix-he
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { officialEmptyDesktopPatchContent } from '../patch/patch-file-empty.js';

const OFFICIAL_WEB_BUNDLES = ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] as const;

export interface EnsureWebProfileInput {
  dependencies: Record<string, string>;
  bundles: string[];
}

export interface EnsureWebProfileResult {
  packageJsonWritten: boolean;
  patchWritten: boolean;
}

type ProfilePackageJson = {
  name?: string;
  private?: boolean;
  dependencies?: Record<string, string>;
  dsh?: { profile?: { bundles?: string[] } };
  [key: string]: unknown;
};

const bundlesForNewProfile = (enterpriseBundles: string[]): string[] => {
  const seen = new Set<string>(OFFICIAL_WEB_BUNDLES);
  const out: string[] = [...OFFICIAL_WEB_BUNDLES];
  for (const name of enterpriseBundles) {
    if (seen.has(name)) continue;
    seen.add(name);
    out.push(name);
  }
  return out;
};

const appendMissingBundles = (existing: string[], enterpriseBundles: string[]): string[] => {
  const set = new Set(existing);
  const out = [...existing];
  for (const name of enterpriseBundles) {
    if (set.has(name)) continue;
    set.add(name);
    out.push(name);
  }
  return out;
};

const applyDependencies = (
  deps: Record<string, string>,
  incoming: Record<string, string>,
): Record<string, string> => {
  const next = { ...deps };
  for (const [key, value] of Object.entries(incoming)) {
    next[key] = value;
  }
  return next;
};

const stableStringifyPackageJson = (pkg: ProfilePackageJson): string =>
  `${JSON.stringify(pkg, null, 2)}\n`;

const buildNewPackageJson = (input: EnsureWebProfileInput): ProfilePackageJson => ({
  name: 'dsh-profile-web',
  private: true,
  dependencies: { ...input.dependencies },
  dsh: {
    profile: {
      bundles: bundlesForNewProfile(input.bundles),
    },
  },
});

const mergeExistingPackageJson = (
  pkg: ProfilePackageJson,
  input: EnsureWebProfileInput,
): ProfilePackageJson => {
  const dependencies = applyDependencies(pkg.dependencies ?? {}, input.dependencies);
  const profile = pkg.dsh?.profile ?? {};
  const bundles = appendMissingBundles(profile.bundles ?? [], input.bundles);
  return {
    ...pkg,
    dependencies,
    dsh: {
      ...pkg.dsh,
      profile: {
        ...profile,
        bundles,
      },
    },
  };
};

const pruneEnterpriseDeps = (
  pkg: ProfilePackageJson,
  keepLoadNames: Set<string>,
): ProfilePackageJson => {
  const dependencies: Record<string, string> = {};
  for (const [key, value] of Object.entries(pkg.dependencies ?? {})) {
    if (!key.startsWith('@local/')) {
      dependencies[key] = value;
      continue;
    }
    if (keepLoadNames.has(key)) dependencies[key] = value;
  }
  const bundles = (pkg.dsh?.profile?.bundles ?? []).filter(
    (name) => !name.startsWith('@local/') || keepLoadNames.has(name),
  );
  return {
    ...pkg,
    dependencies,
    dsh: {
      ...pkg.dsh,
      profile: {
        ...pkg.dsh?.profile,
        bundles,
      },
    },
  };
};

/**
 * 确保 profiles/web 的 package.json 与 cordis.patch.yml 存在；企业包仅以 link 依赖登记
 */
export function ensureWebProfile(
  webDir: string,
  input: EnsureWebProfileInput,
  keepLoadNames?: Set<string>,
): EnsureWebProfileResult {
  mkdirSync(webDir, { recursive: true });

  const pkgPath = join(webDir, 'package.json');
  const patchPath = join(webDir, 'cordis.patch.yml');

  let packageJsonWritten = false;
  if (!existsSync(pkgPath)) {
    writeFileSync(pkgPath, stableStringifyPackageJson(buildNewPackageJson(input)), 'utf8');
    packageJsonWritten = true;
  } else {
    const before = readFileSync(pkgPath, 'utf8');
    let pkg = JSON.parse(before) as ProfilePackageJson;
    if (keepLoadNames) {
      pkg = pruneEnterpriseDeps(pkg, keepLoadNames);
    }
    const after = stableStringifyPackageJson(mergeExistingPackageJson(pkg, input));
    if (after !== before) {
      writeFileSync(pkgPath, after, 'utf8');
      packageJsonWritten = true;
    }
  }

  let patchWritten = false;
  if (!existsSync(patchPath)) {
    writeFileSync(patchPath, officialEmptyDesktopPatchContent(), 'utf8');
    patchWritten = true;
  }

  return { packageJsonWritten, patchWritten };
}
