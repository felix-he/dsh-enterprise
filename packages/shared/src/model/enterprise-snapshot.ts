/**
 * @file 企业模型落盘快照
 * @desc 记录上次成功下发的 provider id、model id 与 apiKeyEnv；落盘在 DSH_HOME 根，不含密钥。
 * @author felix-he
 */
import { yamlScalar } from './patch.js';
import type { ModelProfilePatchInput } from './patch.js';

export const ENTERPRISE_MODEL_SNAPSHOT_NAME = 'enterprise-model-snapshot.yaml';

export interface EnterpriseSnapshotProvider {
  apiKeyEnv: string;
  modelIds: string[];
}

export interface EnterpriseModelSnapshot {
  version: 1;
  providers: Record<string, EnterpriseSnapshotProvider>;
  /** 上次成功下发是否写入过 agent-default-model；缺省按 false */
  defaultModelApplied?: boolean;
}

/**
 * 从本次下发文档组装落盘快照（成功写入后记录企业事实，不含员工自加项）
 */
export function buildEnterpriseModelSnapshot(doc: ModelProfilePatchInput): EnterpriseModelSnapshot {
  const providers: Record<string, EnterpriseSnapshotProvider> = {};
  for (const p of [...doc.catalogProviders, ...doc.customProviders]) {
    providers[p.providerId] = {
      apiKeyEnv: p.apiKeyEnv,
      modelIds: p.models.map((m) => m.id),
    };
  }
  return { version: 1, providers, defaultModelApplied: doc.defaultModel != null };
}

/**
 * 解析 home 根快照 YAML；格式非法或为空时返回 null
 */
export function parseEnterpriseModelSnapshot(raw: string): EnterpriseModelSnapshot | null {
  const text = raw.replace(/\r\n/g, '\n');
  if (!text.trim()) return null;
  const lines = text.split('\n');
  let version: number | null = null;
  let defaultModelApplied = false;
  let inProviders = false;
  let currentProvider: string | null = null;
  let currentEnv: string | null = null;
  let inModelIds = false;
  const providers: Record<string, EnterpriseSnapshotProvider> = {};

  const finishProvider = () => {
    if (!currentProvider || !currentEnv) return;
    const prev = providers[currentProvider];
    providers[currentProvider] = {
      apiKeyEnv: currentEnv,
      modelIds: prev?.modelIds ?? [],
    };
  };

  for (const line of lines) {
    if (line.startsWith('version:')) {
      const v = Number.parseInt(line.slice('version:'.length).trim(), 10);
      version = Number.isFinite(v) ? v : null;
      continue;
    }
    if (line.startsWith('defaultModelApplied:')) {
      const v = line.slice('defaultModelApplied:'.length).trim();
      defaultModelApplied = v === 'true';
      continue;
    }
    if (line === 'providers:') {
      inProviders = true;
      continue;
    }
    if (!inProviders) continue;

    const providerMatch = /^ {2}([a-z0-9-]+):\s*$/.exec(line);
    if (providerMatch) {
      finishProvider();
      currentProvider = providerMatch[1] ?? null;
      currentEnv = null;
      inModelIds = false;
      continue;
    }

    if (!currentProvider) continue;

    const envMatch = /^ {4}apiKeyEnv:\s+(\S+)\s*$/.exec(line);
    if (envMatch) {
      currentEnv = envMatch[1] ?? null;
      continue;
    }
    if (line.trim() === 'modelIds:') {
      inModelIds = true;
      providers[currentProvider] = {
        apiKeyEnv: currentEnv ?? providers[currentProvider]?.apiKeyEnv ?? '',
        modelIds: providers[currentProvider]?.modelIds ?? [],
      };
      continue;
    }
    const modelMatch = /^ {6}- (.+)$/.exec(line);
    if (inModelIds && modelMatch) {
      let id = (modelMatch[1] ?? '').trim();
      if ((id.startsWith('"') && id.endsWith('"')) || (id.startsWith("'") && id.endsWith("'"))) {
        id = id.slice(1, -1);
      }
      const row = providers[currentProvider] ?? {
        apiKeyEnv: currentEnv ?? '',
        modelIds: [],
      };
      if (!row.modelIds.includes(id)) row.modelIds.push(id);
      providers[currentProvider] = row;
    }
  }
  finishProvider();

  if (version !== 1) return null;
  return { version: 1, providers, defaultModelApplied };
}

/** 序列化为 YAML 文本 */
export function serializeEnterpriseModelSnapshot(snapshot: EnterpriseModelSnapshot): string {
  const lines: string[] = [
    'version: 1',
    `defaultModelApplied: ${snapshot.defaultModelApplied === true}`,
    'providers:',
  ];
  const ids = Object.keys(snapshot.providers).sort();
  for (const providerId of ids) {
    const row = snapshot.providers[providerId]!;
    lines.push(`  ${providerId}:`);
    lines.push(`    apiKeyEnv: ${row.apiKeyEnv}`);
    lines.push('    modelIds:');
    for (const modelId of row.modelIds) {
      lines.push(`      - ${yamlScalar(modelId)}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

/** 快照中全部企业 apiKeyEnv */
export function enterpriseSnapshotApiKeyEnvs(
  snapshot: EnterpriseModelSnapshot | null,
): Set<string> {
  if (!snapshot) return new Set();
  const out = new Set<string>();
  for (const row of Object.values(snapshot.providers)) {
    if (row.apiKeyEnv) out.add(row.apiKeyEnv);
  }
  return out;
}
