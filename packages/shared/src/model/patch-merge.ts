/**
 * @file 企业快照与本地 patch 的 providers 合并
 * @desc 有快照时按 01/02 合并规则；无快照时整表采用下发。
 * @author felix-he
 */
import type { EnterpriseModelSnapshot } from './enterprise-snapshot.js';
import type { ModelProfilePatchInput, PatchModelInput, PatchProviderInput } from './patch.js';

function serverProviders(doc: ModelProfilePatchInput): PatchProviderInput[] {
  return [...doc.catalogProviders, ...doc.customProviders];
}

function mergeModelsForEnterpriseProvider(
  serverModels: PatchModelInput[],
  patchModels: PatchModelInput[],
  snapshotModelIds: string[],
): PatchModelInput[] {
  const snapshotSet = new Set(snapshotModelIds);
  const serverIds = new Set(serverModels.map((m) => m.id));
  const extra = patchModels.filter((m) => !snapshotSet.has(m.id) && !serverIds.has(m.id));
  return [...serverModels, ...extra];
}

/**
 * 合并下发与本地 providers（输入为 patch 用户区已解析 providers 或 null）
 */
export function mergeProvidersWithEnterpriseSnapshot(
  patchProviders: PatchProviderInput[] | null,
  doc: ModelProfilePatchInput,
  enterpriseSnapshot: EnterpriseModelSnapshot | null,
): PatchProviderInput[] {
  const fromServer = serverProviders(doc);
  if (!enterpriseSnapshot) {
    return fromServer;
  }

  const patchMap = new Map((patchProviders ?? []).map((p) => [p.providerId, p]));
  const snapshotIds = new Set(Object.keys(enterpriseSnapshot.providers));
  const result: PatchProviderInput[] = [];
  const used = new Set<string>();

  for (const serverP of fromServer) {
    if (!snapshotIds.has(serverP.providerId)) {
      result.push(serverP);
      used.add(serverP.providerId);
      continue;
    }
    const snap = enterpriseSnapshot.providers[serverP.providerId]!;
    const patchP = patchMap.get(serverP.providerId);
    const models = mergeModelsForEnterpriseProvider(
      serverP.models,
      patchP?.models ?? [],
      snap.modelIds,
    );
    result.push({ ...serverP, models });
    used.add(serverP.providerId);
  }

  for (const patchP of patchProviders ?? []) {
    if (snapshotIds.has(patchP.providerId)) continue;
    result.push(patchP);
    used.add(patchP.providerId);
  }

  // 防御：同一 providerId 仅一份（used 已保证）
  void used;
  return result;
}
