/**
 * @file 模型配置 sync 落盘
 * @desc 拉取 GET /api/model-profile 后合并企业快照、比较后写入 patch 与凭据 refs；失败仅跳过本步。
 * @author felix-he
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  applyModelProfileToCredentials,
  applyModelProfileToPatch,
  buildEnterpriseModelSnapshot,
  DEEPSEEK_CREDENTIAL_REF,
  ENTERPRISE_MODEL_SNAPSHOT_NAME,
  enterpriseSnapshotApiKeyEnvs,
  parseEnterpriseModelSnapshot,
  serializeEnterpriseModelSnapshot,
  type EnterpriseModelSnapshot,
  type ModelProfileCredentialsInput,
  type ModelProfilePatchInput,
  type PatchProviderInput,
} from '@dsh-enterprise/shared';
import type { ShellConfig, Session } from '../config.js';
import { fetchModelProfile, type ModelProfileDocument, type SyncProfileProvider } from '../api.js';

const DESKTOP_PATCH_REL = join('profiles', 'desktop', 'cordis.patch.yml');
const CREDENTIALS_NAME = '.credentials.yaml';
const REF_KEY_LINE_RE = /^ {2}([A-Za-z0-9_]+):\s*(.*)$/;

function toPatchProvider(p: SyncProfileProvider): PatchProviderInput {
  return {
    providerId: p.providerId,
    displayName: p.displayName,
    protocol: p.protocol,
    baseUrl: p.baseUrl,
    apiKeyEnv: p.apiKeyEnv,
    apiKey: p.apiKey,
    models: p.models.map((m) => ({
      id: m.id,
      displayName: m.displayName,
      contextWindow: m.contextWindow,
      maxOutput: m.maxOutput,
      inputTypes: m.inputTypes,
      reasoningEfforts: m.reasoningEfforts,
    })),
  };
}

function toPatchInput(doc: ModelProfileDocument): ModelProfilePatchInput {
  return {
    catalogProviders: doc.catalogProviders.map(toPatchProvider),
    customProviders: doc.customProviders.map(toPatchProvider),
    defaultModel: doc.defaultModel ?? null,
  };
}

function toCredentialsInput(doc: ModelProfileDocument): ModelProfileCredentialsInput {
  const pick = (p: SyncProfileProvider) => ({ apiKeyEnv: p.apiKeyEnv, apiKey: p.apiKey });
  return {
    deepseekApiKey: doc.deepseekApiKey,
    catalogProviders: doc.catalogProviders.map(pick),
    customProviders: doc.customProviders.map(pick),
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

/**
 * 将下发文档写入企业 home（先算后比较；有变化才写盘并更新企业快照）
 * @param homeDir 企业 DSH_HOME
 * @param doc 下发 JSON
 */
export function applyModelProfileToHome(homeDir: string, doc: ModelProfileDocument): void {
  const patchPath = join(homeDir, DESKTOP_PATCH_REL);
  const credsPath = join(homeDir, CREDENTIALS_NAME);
  const snapshotPath = join(homeDir, ENTERPRISE_MODEL_SNAPSHOT_NAME);

  const patchBefore = existsSync(patchPath) ? readFileSync(patchPath, 'utf8') : '';
  const credsBefore = existsSync(credsPath) ? readFileSync(credsPath, 'utf8') : '';
  const enterpriseSnapshot = loadEnterpriseSnapshot(homeDir);

  const patchInput = toPatchInput(doc);
  const credsInput = toCredentialsInput(doc);

  const patchAfter = applyModelProfileToPatch(patchBefore, patchInput, enterpriseSnapshot);
  const credsAfter = applyModelProfileToCredentials(credsBefore, credsInput, enterpriseSnapshot);
  const nextSnapshot = buildEnterpriseModelSnapshot(patchInput);

  const patchNeedsWrite =
    normalizePatchForCompare(patchBefore) !== normalizePatchForCompare(patchAfter);
  const credsNeedsWrite = !modelCredentialRefsUnchanged(
    credsBefore,
    credsAfter,
    credsInput,
    enterpriseSnapshot,
  );
  const snapshotMarkerChanged =
    (enterpriseSnapshot?.defaultModelApplied ?? false) !==
    (nextSnapshot.defaultModelApplied === true);

  if (!patchNeedsWrite && !credsNeedsWrite && !snapshotMarkerChanged) return;

  mkdirSync(join(homeDir, 'profiles', 'desktop'), { recursive: true });
  if (patchNeedsWrite) {
    writeFileSync(patchPath, patchAfter.replace(/\r\n/g, '\n'), 'utf8');
  }
  if (credsNeedsWrite) {
    writeFileSync(credsPath, credsAfter.replace(/\r\n/g, '\n'), 'utf8');
  }
  if (snapshotMarkerChanged || patchNeedsWrite || credsNeedsWrite) {
    writeFileSync(snapshotPath, serializeEnterpriseModelSnapshot(nextSnapshot), 'utf8');
  }
}

/**
 * 从控制面拉取并落盘模型配置；任意失败返回 `{ ok: false }`，不向外抛
 */
export async function trySyncModelProfile(
  cfg: ShellConfig,
  session: Session,
  homeDir: string,
): Promise<{ ok: true } | { ok: false }> {
  try {
    const doc = await fetchModelProfile(cfg, session);
    applyModelProfileToHome(homeDir, doc);
    return { ok: true };
  } catch {
    return { ok: false };
  }
}
