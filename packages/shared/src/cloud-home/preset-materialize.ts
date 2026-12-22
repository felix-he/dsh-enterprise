/**
 * @file 云 home 已授权专家物化
 * @desc 落盘至 enterprise/presets；web profile link 依赖；不处理个人副本、不写 junction。
 * @author felix-he
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { webProfileEnterpriseLink } from './profile-link.js';
import { ensureWebProfile } from './web-profile-ensure.js';

const ENTERPRISE_PUBLISH = 'enterprise-publish';

export interface CloudPresetMaterializeItem {
  presetId: string;
  version: string;
  bundleUrl: string;
  bundleSha256: string;
}

export type FetchCloudPresetBundle = (
  item: CloudPresetMaterializeItem,
  destDir: string,
) => Promise<void>;

export interface StagedCloudPreset {
  presetId: string;
  loadName: string;
}

const presetsRoot = (homeDir: string): string => join(homeDir, 'enterprise', 'presets');

const readPresetPackageName = (presetDir: string): string | null => {
  const pkgPath = join(presetDir, 'package.json');
  if (!existsSync(pkgPath)) return null;
  try {
    const manifest = JSON.parse(readFileSync(pkgPath, 'utf8')) as { name?: string };
    return typeof manifest.name === 'string' ? manifest.name : null;
  } catch {
    return null;
  }
};

const resolvePublishedPresetLoadName = (presetId: string, presetDir: string): string => {
  const expectedCanonical = `@local/dsh-${presetId}-preset`;
  const expectedLegacy = `@local/${presetId}`;
  const actual = readPresetPackageName(presetDir);
  if (actual === expectedCanonical) return expectedCanonical;
  if (actual === expectedLegacy) return expectedLegacy;
  throw new Error(
    `专家 ${presetId} 的 package.json name 无效：当前为 ${actual ?? '缺失'}，允许 ${expectedCanonical} 或 ${expectedLegacy}`,
  );
};

const replacePresetDir = (dir: string): void => {
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
};

const listPresetDirNames = (homeDir: string): string[] => {
  const root = presetsRoot(homeDir);
  if (!existsSync(root)) return [];
  try {
    return readdirSync(root);
  } catch {
    return [];
  }
};

/**
 * 下载并校验专家 bundle 到临时目录；失败时不写 home
 */
export async function stageCloudHomePresets(
  presets: CloudPresetMaterializeItem[],
  fetchBundle: FetchCloudPresetBundle,
): Promise<{ stagingRoot: string; staged: StagedCloudPreset[] }> {
  const stagingRoot = mkdtempSync(join(tmpdir(), 'cloud-preset-stage-'));
  const staged: StagedCloudPreset[] = [];

  for (const item of presets) {
    if (item.presetId === ENTERPRISE_PUBLISH) continue;
    const stageDir = join(stagingRoot, item.presetId);
    mkdirSync(stageDir, { recursive: true });
    await fetchBundle(item, stageDir);
    const loadName = resolvePublishedPresetLoadName(item.presetId, stageDir);
    staged.push({ presetId: item.presetId, loadName });
  }

  return { stagingRoot, staged };
}

/**
 * 校验通过后替换 enterprise/presets 并更新 web profile
 */
export function commitCloudHomePresets(
  homeDir: string,
  stagingRoot: string,
  staged: StagedCloudPreset[],
  suiteLoadNames: string[],
): string[] {
  mkdirSync(presetsRoot(homeDir), { recursive: true });

  const presetIds = new Set(staged.map((s) => s.presetId));

  for (const { presetId } of staged) {
    const target = join(presetsRoot(homeDir), presetId);
    replacePresetDir(target);
    cpSync(join(stagingRoot, presetId), target, { recursive: true });
  }

  for (const name of listPresetDirNames(homeDir)) {
    if (name === ENTERPRISE_PUBLISH) continue;
    if (presetIds.has(name)) continue;
    rmSync(join(presetsRoot(homeDir), name), { recursive: true, force: true });
  }

  const loadNames = new Set<string>(suiteLoadNames);
  const dependencies: Record<string, string> = {};
  const bundles: string[] = [];
  for (const { presetId, loadName } of staged) {
    loadNames.add(loadName);
    dependencies[loadName] = webProfileEnterpriseLink('presets', presetId);
    if (!bundles.includes(loadName)) bundles.push(loadName);
  }

  ensureWebProfile(join(homeDir, 'profiles', 'web'), { dependencies, bundles }, loadNames);

  return staged.map((s) => s.presetId);
}

/** 兼容旧调用：暂存 + 提交 */
export async function materializeCloudHomePresets(
  homeDir: string,
  presets: CloudPresetMaterializeItem[],
  fetchBundle: FetchCloudPresetBundle,
  suiteLoadNames: string[],
): Promise<string[]> {
  const { stagingRoot, staged } = await stageCloudHomePresets(presets, fetchBundle);
  try {
    return commitCloudHomePresets(homeDir, stagingRoot, staged, suiteLoadNames);
  } finally {
    rmSync(stagingRoot, { recursive: true, force: true });
  }
}
