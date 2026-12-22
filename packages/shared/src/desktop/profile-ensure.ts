/**
 * @file 官方 desktop profile 补文件
 * @desc 缺失时写官方空 desktop profile：合并企业依赖与 bundle；patch 仅补缺官方空文件，企业 loader id 由 sync/reapply 写入。
 * @author felix-he
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { officialEmptyDesktopPatchContent } from '../patch/patch-file-empty.js';

const OFFICIAL_BUNDLES = ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] as const;

export interface EnsureDesktopProfileInput {
  /** 只对这些 dependency 键写入或替换 */
  dependencies: Record<string, string>;
  /** 只保证这些包名出现在 dsh.profile.bundles（缺失则追加） */
  bundles: string[];
}

export interface EnsureDesktopProfileResult {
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
  const seen = new Set<string>(OFFICIAL_BUNDLES);
  const out: string[] = [...OFFICIAL_BUNDLES];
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

const buildNewPackageJson = (input: EnsureDesktopProfileInput): ProfilePackageJson => ({
  name: 'dsh-profile-desktop',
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
  input: EnsureDesktopProfileInput,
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

/**
 * 确保 profiles/desktop 的 package.json 与 cordis.patch.yml 满足官方 profile 补全契约（依赖/bundle 合并，patch 文件存在性）
 * @param desktopDir profiles/desktop 目录绝对路径
 * @param input 企业依赖与 bundle 名
 */
export function ensureDesktopProfile(
  desktopDir: string,
  input: EnsureDesktopProfileInput,
): EnsureDesktopProfileResult {
  mkdirSync(desktopDir, { recursive: true });

  const pkgPath = join(desktopDir, 'package.json');
  const patchPath = join(desktopDir, 'cordis.patch.yml');

  let packageJsonWritten = false;
  if (!existsSync(pkgPath)) {
    writeFileSync(pkgPath, stableStringifyPackageJson(buildNewPackageJson(input)), 'utf8');
    packageJsonWritten = true;
  } else {
    const before = readFileSync(pkgPath, 'utf8');
    const pkg = JSON.parse(before) as ProfilePackageJson;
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

/** 官方空 patch 全文（测试与对照用） */
export { officialEmptyDesktopPatchContent } from '../patch/patch-file-empty.js';
