/**
 * @file 权益清单 preset / 副本物化
 * @desc 解包至 home/enterprise/presets/，维护 desktop @local 依赖、bundles 与
 *   node_modules junction。已发布专家：落盘目录为 enterprise/presets/<presetId>，桌面
 *   装载名读包内 package.json name（创造契约为 @local/dsh-<id>-preset；旧包可为
 *   @local/<id>）。个人副本始终用 @local/<copyId>。单次同步覆盖：已发布专家整目录
 *   替换并注册；清单中消失则取消两套已发布别名注册并删目录；enterprise-publish 不覆盖；
 *   副本目录已存在则不下载；不在当前账号 copies[] 的副本目录只取消注册、目录保留；源专家
 *   不在 presets[] 时 copies[] 仍含该副本则不取消其注册。
 * @author felix-he
 */
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  readdirSync,
  rmSync,
  rmdirSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';

const ENTERPRISE_PUBLISH = 'enterprise-publish';

const LOCAL_SCOPE = '@local/';

export interface PresetMaterializeItem {
  id: string;
  version: string;
  bundleUrl: string;
  bundleSha256: string;
}

export interface PresetMaterializeInput {
  presets: PresetMaterializeItem[];
  copies: PresetMaterializeItem[];
}

export type FetchPresetBundle = (item: PresetMaterializeItem, destDir: string) => Promise<void>;

export interface PresetMaterializeResult {
  downloaded: string[];
  keptLocal: string[];
}

const presetsRoot = (homeDir: string): string => join(homeDir, 'enterprise', 'presets');
const homeProfiles = (homeDir: string): string => join(homeDir, 'profiles');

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

/** 拆掉 node_modules/@local 下占位：junction/符号链接只卸占位，真实目录整棵移除（不删 link 目标） */
const removeMountPlaceholder = (mountPath: string): void => {
  const parent = dirname(mountPath);
  const name = basename(mountPath);
  if (!junctionEntryExists(parent, name) && !existsSync(mountPath)) return;
  try {
    const stat = lstatSync(mountPath);
    if (stat.isSymbolicLink()) {
      removeJunctionEntry(mountPath);
      return;
    }
    if (stat.isDirectory()) {
      try {
        readlinkSync(mountPath);
        removeJunctionEntry(mountPath);
        return;
      } catch {
        rmSync(mountPath, { recursive: true, force: true });
      }
    }
  } catch (err) {
    if ((err as { code?: string }).code !== 'ENOENT') throw err;
  }
};

const loadSuffixFromPackageName = (packageName: string): string => {
  if (packageName.startsWith(LOCAL_SCOPE)) return packageName.slice(LOCAL_SCOPE.length);
  return packageName;
};

type DesktopPkg = {
  dependencies: Record<string, string>;
  dsh: { profile: { bundles: string[] } };
};

const readDesktopPkg = (homeDir: string): { path: string; pkg: DesktopPkg } => {
  const path = join(homeProfiles(homeDir), 'desktop', 'package.json');
  const pkg = JSON.parse(readFileSync(path, 'utf8')) as DesktopPkg;
  return { path, pkg };
};

const writeDesktopPkg = (path: string, pkg: DesktopPkg): void => {
  writeFileSync(path, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
};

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

/**
 * 已发布专家桌面装载名：包内 name 须为创造契约或旧包形态
 * @throws Error 包名缺失或不在允许集合内（写 profile 之前抛出）
 */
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

const registerLocalBundle = (homeDir: string, loadName: string, presetDir: string): void => {
  const { path, pkg } = readDesktopPkg(homeDir);
  pkg.dependencies[loadName] = `link:${presetDir}`;
  if (!pkg.dsh.profile.bundles.includes(loadName)) pkg.dsh.profile.bundles.push(loadName);
  writeDesktopPkg(path, pkg);

  const junctionDir = join(homeProfiles(homeDir), 'desktop', 'node_modules', '@local');
  mkdirSync(junctionDir, { recursive: true });
  const junctionSuffix = loadSuffixFromPackageName(loadName);
  const junctionPath = join(junctionDir, junctionSuffix);
  if (junctionEntryExists(junctionDir, junctionSuffix)) removeMountPlaceholder(junctionPath);
  symlinkSync(presetDir, junctionPath, 'junction');
};

const unregisterLocalBundle = (homeDir: string, junctionSuffix: string): void => {
  const localName = `@local/${junctionSuffix}`;
  const { path, pkg } = readDesktopPkg(homeDir);
  delete pkg.dependencies[localName];
  pkg.dsh.profile.bundles = pkg.dsh.profile.bundles.filter((b) => b !== localName);
  writeDesktopPkg(path, pkg);

  const junctionDir = join(homeProfiles(homeDir), 'desktop', 'node_modules', '@local');
  const junctionPath = join(junctionDir, junctionSuffix);
  if (junctionEntryExists(junctionDir, junctionSuffix)) removeMountPlaceholder(junctionPath);
};

/** 已发布专家：卸掉目录名别名与创造契约别名两套注册 */
const unregisterPublishedPreset = (homeDir: string, presetId: string): void => {
  unregisterLocalBundle(homeDir, presetId);
  unregisterLocalBundle(homeDir, `dsh-${presetId}-preset`);
};

/** 盘上目录是否以已发布专家自有包名自描述（创造契约或旧包形态） */
const isOwnPublishedPresetPackageName = (dirName: string, presetDir: string): boolean => {
  const actual = readPresetPackageName(presetDir);
  return actual === `@local/dsh-${dirName}-preset` || actual === `@local/${dirName}`;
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
 * 按权益清单物化已发布专家与个人副本，并收敛盘上多余目录的注册态
 * @param homeDir 企业 home 根
 * @param input 清单 presets / copies（id 分别为 presetId 与 copyId）
 * @param fetchBundle 下载验签解包回调；已发布专家落盘前由本函数整目录替换目标目录
 */
export async function materializeAccountPresets(
  homeDir: string,
  input: PresetMaterializeInput,
  fetchBundle: FetchPresetBundle,
): Promise<PresetMaterializeResult> {
  mkdirSync(presetsRoot(homeDir), { recursive: true });

  const presetIds = new Set(
    input.presets.filter((p) => p.id !== ENTERPRISE_PUBLISH).map((p) => p.id),
  );
  const copyIds = new Set(input.copies.map((c) => c.id));

  const downloaded: string[] = [];
  const keptLocal: string[] = [];

  for (const item of input.presets) {
    if (item.id === ENTERPRISE_PUBLISH) continue;
    const presetDir = join(presetsRoot(homeDir), item.id);
    replacePresetDir(presetDir);
    await fetchBundle(item, presetDir);
    const loadName = resolvePublishedPresetLoadName(item.id, presetDir);
    registerLocalBundle(homeDir, loadName, presetDir);
    if (loadName === `@local/dsh-${item.id}-preset`) {
      unregisterLocalBundle(homeDir, item.id);
    }
    downloaded.push(item.id);
  }

  for (const item of input.copies) {
    const presetDir = join(presetsRoot(homeDir), item.id);
    const copyLoadName = `@local/${item.id}`;
    if (existsSync(presetDir)) {
      registerLocalBundle(homeDir, copyLoadName, presetDir);
      keptLocal.push(item.id);
    } else {
      mkdirSync(presetDir, { recursive: true });
      await fetchBundle(item, presetDir);
      registerLocalBundle(homeDir, copyLoadName, presetDir);
      downloaded.push(item.id);
    }
  }

  for (const name of listPresetDirNames(homeDir)) {
    if (name === ENTERPRISE_PUBLISH) continue;
    if (presetIds.has(name) || copyIds.has(name)) continue;
    const presetDir = join(presetsRoot(homeDir), name);
    if (name.startsWith('copy-') && !isOwnPublishedPresetPackageName(name, presetDir)) {
      unregisterLocalBundle(homeDir, name);
      continue;
    }
    unregisterPublishedPreset(homeDir, name);
    rmSync(presetDir, { recursive: true, force: true });
  }

  return { downloaded, keptLocal };
}
