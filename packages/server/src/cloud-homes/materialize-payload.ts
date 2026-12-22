/**
 * @file 云 home 物化载荷拼装
 * @desc 按账号 ID 拼装权益清单、模型 patch 输入与三类启动凭据；响应形态供监督进程落盘。
 * @author felix-he
 */
import { and, desc, eq } from 'drizzle-orm';
import type { CloudHomeMaterializePayload, ModelProfilePatchInput } from '@dsh-enterprise/shared';
import { db } from '../db/index.js';
import { accounts, artifacts, presetGrants, presetVersions, presets } from '../db/schema.js';
import { mintExtensionSubmitCredential, mintSubmitCredential } from '../auth/submit-credentials.js';
import { mintKct } from '../kb/credentials.js';
import { signingPublicKey } from '../artifacts/register.js';
import { resolveBrandingServerUrl } from '../desktop-packages/package.js';
import { ENTERPRISE_PUBLISH_PRESET_ID, visiblePresetIds } from '../presets/access.js';
import { assembleProfile } from '../model-profile/apply.js';
import { loadDefaultModel, loadModelSnapshot } from '../model-profile/store.js';
import type { SyncProvider } from '../model-profile/types.js';

function toPatchProvider(p: SyncProvider): ModelProfilePatchInput['catalogProviders'][number] {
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

async function buildModelMaterializeFields(): Promise<{
  modelProfile: ModelProfilePatchInput;
  deepseekApiKey: string | null;
}> {
  const snapshot = await loadModelSnapshot();
  const defaultModel = await loadDefaultModel();
  const doc = assembleProfile(snapshot);
  return {
    modelProfile: {
      catalogProviders: doc.catalogProviders.map(toPatchProvider),
      customProviders: doc.customProviders.map(toPatchProvider),
      defaultModel: defaultModel ?? null,
    },
    deepseekApiKey: doc.deepseekApiKey,
  };
}

/**
 * 为指定账号生成监督进程物化载荷（凭据明文仅经 HTTPS 交给监督进程）
 */
export async function buildCloudMaterializePayload(
  accountId: string,
): Promise<CloudHomeMaterializePayload> {
  const serverUrl = resolveBrandingServerUrl().replace(/\/+$/, '');

  const accountRows = await db
    .select({
      username: accounts.username,
      displayName: accounts.displayName,
    })
    .from(accounts)
    .where(eq(accounts.id, accountId))
    .limit(1);
  const accountIdentity = accountRows[0];
  if (!accountIdentity) {
    throw new Error('account_not_found');
  }

  const rows = await db
    .selectDistinctOn([presets.presetId], {
      presetId: presets.presetId,
      version: presetVersions.version,
      sha256: presetVersions.bundleSha256,
    })
    .from(presets)
    .innerJoin(presetVersions, eq(presetVersions.presetId, presets.presetId))
    .where(and(eq(presets.status, 'published'), eq(presetVersions.status, 'published')))
    .orderBy(presets.presetId, desc(presetVersions.createdAt));

  const accountGrants = await db
    .select({ presetId: presetGrants.presetId })
    .from(presetGrants)
    .where(eq(presetGrants.accountId, accountId));

  const visibleIds = new Set(
    visiblePresetIds(
      rows.map((row) => row.presetId),
      accountId,
      accountGrants.map((grant) => ({ presetId: grant.presetId, accountId })),
    ),
  );
  const visibleRows = rows.filter(
    (row) => row.presetId !== ENTERPRISE_PUBLISH_PRESET_ID && visibleIds.has(row.presetId),
  );

  const artifactRows = await db
    .select({
      artifactId: artifacts.artifactId,
      version: artifacts.version,
      manifestSha256: artifacts.manifestSha256,
    })
    .from(artifacts)
    .where(eq(artifacts.status, 'registered'))
    .orderBy(desc(artifacts.createdAt))
    .limit(1);
  const latest = artifactRows[0];

  const kct = await mintKct(accountId);
  const submit = await mintSubmitCredential(accountId);
  const extension = await mintExtensionSubmitCredential(accountId);

  return {
    serverUrl,
    account: {
      username: accountIdentity.username,
      displayName: accountIdentity.displayName,
    },
    signingPublicKey,
    trustedPublicKeys: [signingPublicKey],
    artifact: latest
      ? {
          artifactId: latest.artifactId,
          version: latest.version,
          manifestSha256: latest.manifestSha256,
          downloadUrl: `/api/artifacts/${latest.artifactId}/${latest.version}/download`,
        }
      : null,
    presets: visibleRows.map((r) => ({
      presetId: r.presetId,
      version: r.version,
      bundleUrl: `/api/presets/${r.presetId}/versions/${r.version}/download`,
      bundleSha256: r.sha256,
    })),
    ...(await buildModelMaterializeFields()),
    credentials: {
      enterpriseKb: kct.token,
      enterpriseSubmit: submit?.token,
      enterpriseExtensionSubmit: extension.token,
    },
  };
}

export async function findAccountIdByUsername(username: string): Promise<string | null> {
  const rows = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(eq(accounts.username, username))
    .limit(1);
  return rows[0]?.id ?? null;
}

/**
 * 查询云 home 当前物化使用的正式装配包。
 * @returns 最近登记的装配包；没有已登记版本时返回 null
 */
export async function latestCloudArtifact() {
  const [artifact] = await db
    .select({
      artifactId: artifacts.artifactId,
      version: artifacts.version,
      manifestSha256: artifacts.manifestSha256,
    })
    .from(artifacts)
    .where(eq(artifacts.status, 'registered'))
    .orderBy(desc(artifacts.createdAt))
    .limit(1);
  return artifact
    ? {
        ...artifact,
        downloadUrl: '/api/artifacts/' + artifact.artifactId + '/' + artifact.version + '/download',
      }
    : null;
}

/**
 * 使用企业当前模型配置和正式装配包准备隔离的验收 home。
 * @returns 不含账号令牌或模型 API 密钥的物化载荷
 */
export async function buildCloudRuntimeProbePayload(): Promise<CloudHomeMaterializePayload> {
  const { modelProfile } = await buildModelMaterializeFields();
  return {
    serverUrl: resolveBrandingServerUrl(),
    account: { username: 'runtime-probe', displayName: null },
    signingPublicKey,
    trustedPublicKeys: [signingPublicKey],
    artifact: await latestCloudArtifact(),
    presets: [],
    modelProfile: {
      ...modelProfile,
      catalogProviders: modelProfile.catalogProviders.map((provider) => ({
        ...provider,
        apiKey: null,
      })),
      customProviders: modelProfile.customProviders.map((provider) => ({
        ...provider,
        apiKey: null,
      })),
    },
    deepseekApiKey: null,
    credentials: {},
  };
}
