/**
 * @file 云 home 权益物化
 * @desc 验签装配包、企业套件与已授权专家、web patch、启动前三类凭据；不处理 copies[]。
 * @author felix-he
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyEnterpriseDesktopPatch } from '../patch/apply-enterprise-patch.js';
import type { TrimProfile } from '../artifact/builder.js';
import { applyCloudHomeCredentialRefs, type CloudHomeCredentialRefs } from '../credentials/refs.js';
import { mountCloudHomeEnterprise } from './enterprise-mount.js';
import {
  commitCloudHomePresets,
  stageCloudHomePresets,
  type CloudPresetMaterializeItem,
  type FetchCloudPresetBundle,
} from './preset-materialize.js';
import {
  applyModelProfileToCredentials,
  DEEPSEEK_CREDENTIAL_REF,
  type ModelProfileCredentialsInput,
} from '../model/credentials.js';
import {
  buildEnterpriseModelSnapshot,
  ENTERPRISE_MODEL_SNAPSHOT_NAME,
  enterpriseSnapshotApiKeyEnvs,
  parseEnterpriseModelSnapshot,
  serializeEnterpriseModelSnapshot,
  type EnterpriseModelSnapshot,
} from '../model/enterprise-snapshot.js';
import {
  applyModelProfileToPatch,
  type ModelProfilePatchInput,
  type PatchProviderInput,
} from '../model/patch.js';
import { applyCloudHomeMnemonPatch } from './mnemon-patch.js';
import { applyCloudHomeWorkspaceControllerPatch } from './workspace-patch.js';
import { verifyArtifact } from '../artifact/manifest.js';
import { extractTar } from '../artifact/tar.js';

export type CloudMaterializeDownload = (absoluteUrl: string, destPath: string) => Promise<void>;

export interface CloudMaterializeArtifactPointer {
  artifactId: string;
  version: string;
  manifestSha256: string;
  downloadUrl: string;
}

export interface CloudHomeMaterializePayload {
  serverUrl: string;
  signingPublicKey: string;
  trustedPublicKeys: string[];
  artifact: CloudMaterializeArtifactPointer | null;
  presets: CloudPresetMaterializeItem[];
  modelProfile: ModelProfilePatchInput;
  deepseekApiKey: string | null;
  account: {
    username: string;
    displayName: string | null;
  };
  credentials: CloudHomeCredentialRefs;
}

export type CloudHomeMaterializeResult =
  { ok: true } | { ok: false; reason: 'no_artifact' | 'verify_failed' };

export interface CloudHomeMaterializeOptions {
  /** 写入 home/.dsh-enterprise/config.json 的 serverUrl；未指定时用 payload.serverUrl */
  enterpriseConfigServerUrl?: string;
}

const sha256File = (p: string): string =>
  createHash('sha256').update(readFileSync(p)).digest('hex');

const CREDENTIALS_NAME = '.credentials.yaml';
const ENTERPRISE_SHELL_DIR = '.dsh-enterprise';
const ENTERPRISE_CONFIG_JSON = 'config.json';
const ENTERPRISE_ACCOUNT_JSON = 'enterprise-account.json';

function enterpriseConfigJsonContent(serverUrl: string): string {
  const normalized = serverUrl.replace(/\/$/, '');
  return `${JSON.stringify({ serverUrl: normalized })}\n`;
}

/** 物化企业服务地址到 home/.dsh-enterprise/config.json；内容不变则跳过重写 */
function writeEnterpriseServerUrlConfig(homeDir: string, serverUrl: string): void {
  const configPath = join(homeDir, ENTERPRISE_SHELL_DIR, ENTERPRISE_CONFIG_JSON);
  const next = enterpriseConfigJsonContent(serverUrl);
  mkdirSync(join(homeDir, ENTERPRISE_SHELL_DIR), { recursive: true });
  if (existsSync(configPath) && readFileSync(configPath, 'utf8') === next) return;
  writeFileSync(configPath, next, 'utf8');
}

function enterpriseAccountJsonContent(account: {
  username: string;
  displayName: string | null;
}): string {
  return `${JSON.stringify({
    username: account.username,
    displayName: account.displayName,
  })}\n`;
}

/** 写入 home 根 enterprise-account.json（仅用户名与显示名，无令牌）；内容不变则跳过重写 */
function writeEnterpriseAccountIdentity(
  homeDir: string,
  account: { username: string; displayName: string | null },
): void {
  const accountPath = join(homeDir, ENTERPRISE_ACCOUNT_JSON);
  const next = enterpriseAccountJsonContent(account);
  if (existsSync(accountPath) && readFileSync(accountPath, 'utf8') === next) return;
  writeFileSync(accountPath, next, 'utf8');
}
const REF_KEY_LINE_RE = /^ {2}([A-Za-z0-9_]+):\s*(.*)$/;

function toCredentialsInput(payload: CloudHomeMaterializePayload): ModelProfileCredentialsInput {
  const pick = (p: PatchProviderInput) => ({
    apiKeyEnv: p.apiKeyEnv,
    apiKey: p.apiKey ?? null,
  });
  return {
    deepseekApiKey: payload.deepseekApiKey,
    catalogProviders: payload.modelProfile.catalogProviders.map(pick),
    customProviders: payload.modelProfile.customProviders.map(pick),
  };
}

function normalizePatchForCompare(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join('\n');
}

function parseRefValue(raw: string): string | null {
  const t = raw.trim();
  if (t === '' || t === 'null') return null;
  if (t.startsWith('"') && t.endsWith('"')) {
    return t.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  }
  return t;
}

function readCredentialRefMap(credentialsRaw: string): Map<string, string | null> {
  const map = new Map<string, string | null>();
  if (!credentialsRaw.trim()) return map;
  const lines = credentialsRaw.replace(/\r\n/g, '\n').split('\n');
  let inRefs = false;
  for (const line of lines) {
    if (line === 'refs:') {
      inRefs = true;
      continue;
    }
    if (!inRefs) continue;
    if (line.startsWith('  ')) {
      const m = REF_KEY_LINE_RE.exec(line);
      if (m) map.set(m[1] ?? '', parseRefValue(m[2] ?? ''));
      continue;
    }
    if (line.trim() !== '') inRefs = false;
  }
  return map;
}

function managedCredentialRefKeys(
  credsInput: ModelProfileCredentialsInput,
  enterpriseSnapshot: EnterpriseModelSnapshot | null,
): Set<string> {
  const keys = new Set<string>([DEEPSEEK_CREDENTIAL_REF]);
  for (const p of [...credsInput.catalogProviders, ...credsInput.customProviders]) {
    keys.add(p.apiKeyEnv);
  }
  for (const env of enterpriseSnapshotApiKeyEnvs(enterpriseSnapshot)) {
    keys.add(env);
  }
  return keys;
}

function modelCredentialRefsUnchanged(
  credsBefore: string,
  credsAfter: string,
  credsInput: ModelProfileCredentialsInput,
  enterpriseSnapshot: EnterpriseModelSnapshot | null,
): boolean {
  const before = readCredentialRefMap(credsBefore);
  const after = readCredentialRefMap(credsAfter);
  for (const key of managedCredentialRefKeys(credsInput, enterpriseSnapshot)) {
    if ((before.get(key) ?? null) !== (after.get(key) ?? null)) return false;
  }
  return true;
}

function loadEnterpriseSnapshot(homeDir: string): EnterpriseModelSnapshot | null {
  const snapshotPath = join(homeDir, ENTERPRISE_MODEL_SNAPSHOT_NAME);
  if (!existsSync(snapshotPath)) return null;
  return parseEnterpriseModelSnapshot(readFileSync(snapshotPath, 'utf8'));
}

const resolveUrl = (serverUrl: string, path: string): string => {
  if (path.startsWith('http://') || path.startsWith('https://')) return path;
  const base = serverUrl.replace(/\/$/, '');
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
};

const readTrimProfile = (artifactRoot: string): TrimProfile | null => {
  const trimProfilePath = join(artifactRoot, 'trim-profile.json');
  if (!existsSync(trimProfilePath)) return null;
  try {
    return JSON.parse(readFileSync(trimProfilePath, 'utf8')) as TrimProfile;
  } catch {
    return null;
  }
};

/**
 * 将控制面组装的物化载荷写入云 home；验签失败时不改动已有企业树
 */
export async function runCloudHomeMaterialize(
  homeDir: string,
  payload: CloudHomeMaterializePayload,
  download: CloudMaterializeDownload,
  options?: CloudHomeMaterializeOptions,
): Promise<CloudHomeMaterializeResult> {
  mkdirSync(homeDir, { recursive: true });

  if (!payload.artifact) {
    return { ok: false, reason: 'no_artifact' };
  }

  const tmpDir = join(tmpdir(), `cloud-materialize-${Date.now()}`);
  const tarPath = `${tmpDir}.tar`;
  mkdirSync(tmpDir, { recursive: true });

  try {
    await download(resolveUrl(payload.serverUrl, payload.artifact.downloadUrl), tarPath);
    await extractTar(tarPath, tmpDir);

    const manifestHash = sha256File(join(tmpDir, 'manifest.json'));
    if (manifestHash !== payload.artifact.manifestSha256) {
      return { ok: false, reason: 'verify_failed' };
    }

    const keys =
      payload.trustedPublicKeys.length > 0 ? payload.trustedPublicKeys : [payload.signingPublicKey];
    let verified = false;
    for (const pem of keys) {
      if (pem && verifyArtifact(tmpDir, pem).ok) {
        verified = true;
        break;
      }
    }
    if (!verified) {
      return { ok: false, reason: 'verify_failed' };
    }

    const trimProfile = readTrimProfile(tmpDir);
    if (!trimProfile) {
      return { ok: false, reason: 'verify_failed' };
    }

    const presetFetch: FetchCloudPresetBundle = async (item, destDir) => {
      const presetTar = join(tmpDir, `${item.presetId}.tar`);
      await download(resolveUrl(payload.serverUrl, item.bundleUrl), presetTar);
      if (sha256File(presetTar) !== item.bundleSha256) {
        throw new Error('preset_verify_failed');
      }
      await extractTar(presetTar, destDir);
      rmSync(presetTar, { force: true });
    };

    let stagingRoot: string;
    let staged: Awaited<ReturnType<typeof stageCloudHomePresets>>['staged'];
    try {
      ({ stagingRoot, staged } = await stageCloudHomePresets(payload.presets, presetFetch));
    } catch (err) {
      if ((err as Error).message === 'preset_verify_failed') {
        return { ok: false, reason: 'verify_failed' };
      }
      throw err;
    }

    try {
      const mount = mountCloudHomeEnterprise(homeDir, tmpDir);

      const buildManifestPath = join(tmpDir, 'build-manifest.json');
      if (existsSync(buildManifestPath)) {
        copyFileSync(buildManifestPath, join(homeDir, 'build-manifest.json'));
      }

      commitCloudHomePresets(homeDir, stagingRoot, staged, mount.loadNames);

      const webPatchPath = join(homeDir, 'profiles', 'web', 'cordis.patch.yml');
      applyEnterpriseDesktopPatch(webPatchPath, {
        trim: trimProfile,
        suiteInserts: mount.suiteInserts,
      });

      const credsPath = join(homeDir, CREDENTIALS_NAME);
      const snapshotPath = join(homeDir, ENTERPRISE_MODEL_SNAPSHOT_NAME);
      const enterpriseSnapshot = loadEnterpriseSnapshot(homeDir);

      const patchRaw = readFileSync(webPatchPath, 'utf8');
      const patchAfterModel = applyModelProfileToPatch(
        patchRaw,
        payload.modelProfile,
        enterpriseSnapshot,
      );
      const patchAfter = applyCloudHomeMnemonPatch(
        applyCloudHomeWorkspaceControllerPatch(patchAfterModel),
      );
      const credsBefore = existsSync(credsPath) ? readFileSync(credsPath, 'utf8') : '';
      const credsInput = toCredentialsInput(payload);
      const credsAfter = applyModelProfileToCredentials(
        credsBefore,
        credsInput,
        enterpriseSnapshot,
      );
      const nextSnapshot = buildEnterpriseModelSnapshot(payload.modelProfile);

      const patchNeedsWrite =
        normalizePatchForCompare(patchRaw) !== normalizePatchForCompare(patchAfter);
      const credsNeedsWrite = !modelCredentialRefsUnchanged(
        credsBefore,
        credsAfter,
        credsInput,
        enterpriseSnapshot,
      );
      const snapshotMarkerChanged =
        (enterpriseSnapshot?.defaultModelApplied ?? false) !==
        (nextSnapshot.defaultModelApplied === true);

      if (patchNeedsWrite) {
        writeFileSync(webPatchPath, patchAfter.replace(/\r\n/g, '\n'), 'utf8');
      }
      if (credsNeedsWrite) {
        writeFileSync(credsPath, credsAfter.replace(/\r\n/g, '\n'), 'utf8');
      }
      if (snapshotMarkerChanged || patchNeedsWrite || credsNeedsWrite) {
        writeFileSync(snapshotPath, serializeEnterpriseModelSnapshot(nextSnapshot), 'utf8');
      }

      applyCloudHomeCredentialRefs(homeDir, payload.credentials);
      writeEnterpriseServerUrlConfig(
        homeDir,
        options?.enterpriseConfigServerUrl ?? payload.serverUrl,
      );
      writeEnterpriseAccountIdentity(homeDir, payload.account);
      return { ok: true };
    } finally {
      rmSync(stagingRoot, { recursive: true, force: true });
    }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
    rmSync(tarPath, { force: true });
  }
}
