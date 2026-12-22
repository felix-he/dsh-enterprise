/**
 * @file 模型配置持久化
 * @desc 两表真源：官方 DeepSeek 单行 + 已保存提供商按条。无官方表行时读 settings 回落。
 * @author felix-he
 */
import { asc, eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import {
  modelDeepseekApiKey,
  modelDefaultModel,
  modelSavedProviders,
  settings,
} from '../db/schema.js';
import { hydrateProviderReasoning } from './apply.js';
import type {
  DefaultModelSelection,
  ModelEntry,
  ProviderKind,
  ReasoningEffortLevel,
  SavedProviderRow,
} from './types.js';
import type { ProviderProtocol } from '../provider-catalog/types.js';

const DEEPSEEK_ROW_ID = 'default';
const SETTINGS_DEEPSEEK_KEY = 'deepseek_api_key';

interface ProviderRecord {
  id: string;
  createdAt: Date;
  providerId: string;
  kind: ProviderKind;
  displayName: string;
  protocol: string;
  baseUrl: string;
  apiKeyEnv: string;
  apiKey: string | null;
  models: unknown;
  reasoningEfforts: unknown;
}

function toSavedRow(record: ProviderRecord): SavedProviderRow {
  return hydrateProviderReasoning({
    id: record.id,
    createdAt: record.createdAt,
    kind: record.kind,
    providerId: record.providerId,
    displayName: record.displayName,
    protocol: record.protocol as ProviderProtocol,
    baseUrl: record.baseUrl,
    apiKeyEnv: record.apiKeyEnv,
    apiKey: record.apiKey,
    models: record.models as ModelEntry[],
    reasoningEfforts: (record.reasoningEfforts as ReasoningEffortLevel[] | null) ?? undefined,
  });
}

async function loadDeepseekOwnershipRow(): Promise<{ apiKey: string | null } | null> {
  const rows = await db
    .select({ apiKey: modelDeepseekApiKey.apiKey })
    .from(modelDeepseekApiKey)
    .where(eq(modelDeepseekApiKey.id, DEEPSEEK_ROW_ID))
    .limit(1);
  return rows[0] ?? null;
}

async function loadLegacyDeepseekKey(): Promise<string | null> {
  const rows = await db
    .select({ value: settings.value })
    .from(settings)
    .where(eq(settings.key, SETTINGS_DEEPSEEK_KEY))
    .limit(1);
  const value = rows[0]?.value;
  return value?.trim() ? value : null;
}

/** 是否经模型模块写入过官方密钥（含清除后的空行） */
export async function hasDeepseekOwnership(): Promise<boolean> {
  return (await loadDeepseekOwnershipRow()) !== null;
}

/**
 * 读取治理真源快照（含 settings 回落）
 */
export async function loadModelSnapshot(): Promise<{
  deepseekApiKey: string | null;
  providers: SavedProviderRow[];
}> {
  const owned = await loadDeepseekOwnershipRow();
  let deepseekApiKey: string | null;
  if (owned) {
    deepseekApiKey = owned.apiKey?.trim() ? owned.apiKey : null;
  } else {
    deepseekApiKey = await loadLegacyDeepseekKey();
  }

  const rows = await db
    .select({
      id: modelSavedProviders.id,
      createdAt: modelSavedProviders.createdAt,
      providerId: modelSavedProviders.providerId,
      kind: modelSavedProviders.kind,
      displayName: modelSavedProviders.displayName,
      protocol: modelSavedProviders.protocol,
      baseUrl: modelSavedProviders.baseUrl,
      apiKeyEnv: modelSavedProviders.apiKeyEnv,
      apiKey: modelSavedProviders.apiKey,
      models: modelSavedProviders.models,
      reasoningEfforts: modelSavedProviders.reasoningEfforts,
    })
    .from(modelSavedProviders)
    .orderBy(asc(modelSavedProviders.createdAt), asc(modelSavedProviders.providerId));

  return {
    deepseekApiKey,
    providers: rows.map((row) => toSavedRow(row as ProviderRecord)),
  };
}

/** 官方密钥是否已保存（管理员读；含 settings 回落） */
export async function isDeepseekApiKeySaved(): Promise<boolean> {
  const snap = await loadModelSnapshot();
  return snap.deepseekApiKey != null && snap.deepseekApiKey.length > 0;
}

/** 首次经模型模块写入时插入单行占位 */
export async function ensureDeepseekOwnership(): Promise<void> {
  const existing = await loadDeepseekOwnershipRow();
  if (existing) return;
  await db.insert(modelDeepseekApiKey).values({ id: DEEPSEEK_ROW_ID, apiKey: null });
}

/** 写入官方密钥（不写 settings） */
export async function setDeepseekApiKey(value: string | null): Promise<void> {
  await ensureDeepseekOwnership();
  await db
    .update(modelDeepseekApiKey)
    .set({ apiKey: value, updatedAt: new Date() })
    .where(eq(modelDeepseekApiKey.id, DEEPSEEK_ROW_ID));
}

export async function getProviderApiKey(providerId: string): Promise<string | null> {
  const rows = await db
    .select({ apiKey: modelSavedProviders.apiKey })
    .from(modelSavedProviders)
    .where(eq(modelSavedProviders.providerId, providerId))
    .limit(1);
  const key = rows[0]?.apiKey;
  return key?.trim() ? key : null;
}

/** 单条 upsert（整行替换） */
export async function upsertSavedProvider(row: SavedProviderRow): Promise<void> {
  const now = new Date();
  await db
    .insert(modelSavedProviders)
    .values({
      id: row.id,
      providerId: row.providerId,
      kind: row.kind,
      displayName: row.displayName,
      protocol: row.protocol,
      baseUrl: row.baseUrl,
      apiKeyEnv: row.apiKeyEnv,
      apiKey: row.apiKey,
      models: row.models,
      reasoningEfforts: null,
      createdAt: row.createdAt,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: modelSavedProviders.providerId,
      set: {
        kind: row.kind,
        displayName: row.displayName,
        protocol: row.protocol,
        baseUrl: row.baseUrl,
        apiKeyEnv: row.apiKeyEnv,
        apiKey: row.apiKey,
        models: row.models,
        reasoningEfforts: null,
        updatedAt: now,
      },
    });
}

/** 按 providerId 删除；不存在返回 false */
export async function deleteSavedProvider(providerId: string): Promise<boolean> {
  const rows = await db
    .delete(modelSavedProviders)
    .where(eq(modelSavedProviders.providerId, providerId))
    .returning({ providerId: modelSavedProviders.providerId });
  return rows.length > 0;
}

const DEFAULT_MODEL_ROW_ID = 'default';

/** 读取已保存默认模型；无行返回 null */
export async function loadDefaultModel(): Promise<DefaultModelSelection | null> {
  const rows = await db
    .select({
      provider: modelDefaultModel.provider,
      model: modelDefaultModel.model,
      reasoningEffort: modelDefaultModel.reasoningEffort,
    })
    .from(modelDefaultModel)
    .where(eq(modelDefaultModel.id, DEFAULT_MODEL_ROW_ID))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  return {
    provider: row.provider,
    model: row.model,
    reasoningEffort: row.reasoningEffort,
  };
}

/** 删除已保存默认模型行；无行也算成功 */
export async function deleteDefaultModel(): Promise<void> {
  await db.delete(modelDefaultModel).where(eq(modelDefaultModel.id, DEFAULT_MODEL_ROW_ID));
}

/** 单行 upsert 默认模型三字段 */
export async function saveDefaultModel(value: DefaultModelSelection): Promise<void> {
  const now = new Date();
  await db
    .insert(modelDefaultModel)
    .values({
      id: DEFAULT_MODEL_ROW_ID,
      provider: value.provider,
      model: value.model,
      reasoningEffort: value.reasoningEffort,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: modelDefaultModel.id,
      set: {
        provider: value.provider,
        model: value.model,
        reasoningEffort: value.reasoningEffort,
        updatedAt: now,
      },
    });
}
