/**
 * @file 模型快照单条校验与下发组装
 * @desc applyDeepseekKey / applyProviderUpsert 单条合并；assembleProfile 产出落盘文档。
 * @author felix-he
 */
import { uuidv7 } from '@dsh-enterprise/shared';
import { PROVIDER_PROTOCOLS, type ProviderProtocol } from '../provider-catalog/types.js';
import {
  INPUT_TYPES,
  PROVIDER_KINDS,
  type ApplyContext,
  type DeepseekKeyInput,
  type ModelEntry,
  type ModelEntryInput,
  type DefaultModelSelection,
  type ModelSnapshot,
  type ProviderKind,
  type ProviderUpsertInput,
  type ReasoningEffortLevel,
  type SavedProviderRow,
  type SyncProfileDocument,
  type SyncProvider,
  type InputType,
} from './types.js';

const PROVIDER_ID = /^[a-z0-9-]+$/;
const PRESET_LEVELS = new Set(['off', 'low', 'medium', 'high', 'max']);

/** 稳定校验文案（与单测逐字对齐） */
export const MODEL_PROFILE_ERRORS = {
  invalidBody: '模型文档格式无效',
  kind: '提供商类型无效',
  providerId: '提供商 id 须为小写字母、数字或连字符',
  providerIdDup: '提供商 id 不能重复',
  catalogIdTaken: '自定义 Provider ID 不能与目录 id 重复',
  displayName: '显示名不能为空',
  baseUrl: 'Base URL 不能为空',
  protocol: 'API 协议无效',
  modelRequired: '每个提供商至少保留一个模型',
  modelId: '模型 id 不能为空',
  inputTypes: '输入类型须包含 text 或 image',
  reasoningRequired: '推理等级打开后须至少保留一个非 off 档',
  reasoningSendValue: '推理档位发送值不能为空',
  providerNotFound: '提供商不存在',
  apiKeyEnvConflict:
    '生成的 apiKeyEnv 不得为 DEEPSEEK_API_KEY，且不得与其他已保存提供商的 apiKeyEnv 相同',
  defaultModelFields: '默认模型的 provider、model、reasoningEffort 必须一起提供',
  defaultModelCombo: '提供商与模型组合不存在',
  defaultModelReasoning: '推理档位未在该模型上声明',
} as const;

const DEEPSEEK_CREDENTIAL_REF = 'DEEPSEEK_API_KEY';

type ApplyFailure = { ok: false; error: string };
type SnapshotOk = { ok: true; snapshot: ModelSnapshot };

/** 首次保存时生成 apiKeyEnv：连字符改下划线、转大写、末尾 _API_KEY */
export function deriveApiKeyEnv(providerId: string): string {
  return `${providerId.replace(/-/g, '_').toUpperCase()}_API_KEY`;
}

/**
 * 首次保存时校验 apiKeyEnv 不与官方引用名及其他行冲突
 */
export function validateApiKeyEnvConflict(
  snapshot: ModelSnapshot,
  providerId: string,
  apiKeyEnv: string,
): ApplyFailure | null {
  if (apiKeyEnv === DEEPSEEK_CREDENTIAL_REF) {
    return { ok: false, error: MODEL_PROFILE_ERRORS.apiKeyEnvConflict };
  }
  for (const row of snapshot.providers) {
    if (row.providerId === providerId) continue;
    if (row.apiKeyEnv === apiKeyEnv) {
      return { ok: false, error: MODEL_PROFILE_ERRORS.apiKeyEnvConflict };
    }
  }
  return null;
}

export function emptySnapshot(): ModelSnapshot {
  return { deepseekApiKey: null, providers: [] };
}

export function sortProvidersByCreatedAt(
  providers: SavedProviderRow[],
  direction: 'asc' | 'desc',
): SavedProviderRow[] {
  const sign = direction === 'asc' ? 1 : -1;
  return [...providers].sort((a, b) => {
    const diff = a.createdAt.getTime() - b.createdAt.getTime();
    if (diff !== 0) return diff * sign;
    return a.providerId.localeCompare(b.providerId) * sign;
  });
}

export function mergeSecret(
  current: string | null,
  apiKey: unknown,
  clear: unknown,
): string | null {
  if (clear === true) return null;
  const next = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (next) return next;
  return current;
}

function parseProtocol(value: unknown): ProviderProtocol | null {
  if (typeof value !== 'string') return null;
  return (PROVIDER_PROTOCOLS as readonly string[]).includes(value)
    ? (value as ProviderProtocol)
    : null;
}

function parseKind(value: unknown): ProviderKind | null {
  return typeof value === 'string' && (PROVIDER_KINDS as readonly string[]).includes(value)
    ? (value as ProviderKind)
    : null;
}

function normalizeInputTypes(raw: unknown, defaultToText: boolean): InputType[] | ApplyFailure {
  if (raw === undefined && defaultToText) return ['text'];
  if (!Array.isArray(raw) || raw.length === 0) {
    return { ok: false, error: MODEL_PROFILE_ERRORS.inputTypes };
  }
  const types: InputType[] = [];
  for (const item of raw) {
    if (typeof item !== 'string' || !(INPUT_TYPES as readonly string[]).includes(item)) {
      return { ok: false, error: MODEL_PROFILE_ERRORS.inputTypes };
    }
    if (!types.includes(item as InputType)) types.push(item as InputType);
  }
  if (types.length === 0) return { ok: false, error: MODEL_PROFILE_ERRORS.inputTypes };
  return types;
}

function normalizeModels(raw: unknown, defaultInputTypes: boolean): ModelEntry[] | ApplyFailure {
  if (!Array.isArray(raw) || raw.length === 0) {
    return { ok: false, error: MODEL_PROFILE_ERRORS.modelRequired };
  }
  const models: ModelEntry[] = [];
  for (const item of raw) {
    if (item == null || typeof item !== 'object') {
      return { ok: false, error: MODEL_PROFILE_ERRORS.modelId };
    }
    const row = item as ModelEntryInput;
    const id = typeof row.id === 'string' ? row.id.trim() : '';
    if (!id) return { ok: false, error: MODEL_PROFILE_ERRORS.modelId };
    const inputTypes = normalizeInputTypes(row.inputTypes, defaultInputTypes);
    if ('ok' in inputTypes) return inputTypes;
    const entry: ModelEntry = { id, inputTypes };
    if (typeof row.displayName === 'string' && row.displayName.trim()) {
      entry.displayName = row.displayName.trim();
    }
    if (typeof row.contextWindow === 'number' && Number.isFinite(row.contextWindow)) {
      entry.contextWindow = row.contextWindow;
    }
    if (typeof row.maxOutput === 'number' && Number.isFinite(row.maxOutput)) {
      entry.maxOutput = row.maxOutput;
    }
    if (row.reasoningEfforts !== undefined) {
      const efforts = normalizeReasoningEfforts(row.reasoningEfforts);
      if (efforts != null && typeof efforts === 'object' && 'ok' in efforts) return efforts;
      if (efforts) entry.reasoningEfforts = efforts;
    }
    models.push(entry);
  }
  return models;
}

/** 读取时把库内提供商级 reasoningEfforts 并入各模型（仅旧数据） */
export function hydrateProviderReasoning(row: SavedProviderRow): SavedProviderRow {
  const legacy = row.reasoningEfforts;
  if (!legacy?.length) return row;
  const models = row.models.map((m) =>
    m.reasoningEfforts?.length ? m : { ...m, reasoningEfforts: legacy },
  );
  return { ...row, models, reasoningEfforts: undefined };
}

function normalizeReasoningEfforts(
  raw: unknown,
): ReasoningEffortLevel[] | undefined | ApplyFailure {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) return { ok: false, error: MODEL_PROFILE_ERRORS.reasoningRequired };
  if (raw.length === 0) return undefined;
  const levels: ReasoningEffortLevel[] = [];
  let hasNonOff = false;
  for (const item of raw) {
    if (item == null || typeof item !== 'object') {
      return { ok: false, error: MODEL_PROFILE_ERRORS.reasoningRequired };
    }
    const row = item as ReasoningEffortLevel;
    const level = typeof row.level === 'string' ? row.level.trim() : '';
    if (!level) return { ok: false, error: MODEL_PROFILE_ERRORS.reasoningRequired };
    if (level !== 'off') hasNonOff = true;
    const sendValue =
      row.sendValue === undefined || row.sendValue === null
        ? ''
        : typeof row.sendValue === 'string'
          ? row.sendValue.trim()
          : '';
    if (level !== 'off' && !sendValue) {
      return { ok: false, error: MODEL_PROFILE_ERRORS.reasoningSendValue };
    }
    if (PRESET_LEVELS.has(level)) {
      levels.push(level === 'off' ? { level } : { level, sendValue });
    } else {
      if (!sendValue) return { ok: false, error: MODEL_PROFILE_ERRORS.reasoningSendValue };
      levels.push({ level, sendValue });
    }
  }
  if (!hasNonOff) return { ok: false, error: MODEL_PROFILE_ERRORS.reasoningRequired };
  return levels;
}

function toSyncProvider(row: SavedProviderRow): SyncProvider {
  const hydrated = hydrateProviderReasoning(row);
  return {
    providerId: hydrated.providerId,
    displayName: hydrated.displayName,
    protocol: hydrated.protocol,
    baseUrl: hydrated.baseUrl,
    apiKeyEnv: hydrated.apiKeyEnv,
    apiKey: hydrated.apiKey,
    models: hydrated.models,
  };
}

/**
 * 从快照组装下发文档
 */
export function assembleProfile(
  snapshot: ModelSnapshot,
): Omit<SyncProfileDocument, 'defaultModel'> {
  const catalogProviders: SyncProvider[] = [];
  const customProviders: SyncProvider[] = [];
  for (const row of sortProvidersByCreatedAt(snapshot.providers, 'asc')) {
    const sync = toSyncProvider(row);
    if (row.kind === 'catalog') catalogProviders.push(sync);
    else customProviders.push(sync);
  }
  return {
    deepseekApiKey: snapshot.deepseekApiKey,
    catalogProviders,
    customProviders,
  };
}

function parseDeepseekInput(input: unknown): DeepseekKeyInput | ApplyFailure {
  if (input == null || typeof input !== 'object') {
    return { ok: false, error: MODEL_PROFILE_ERRORS.invalidBody };
  }
  const row = input as Record<string, unknown>;
  return {
    deepseekApiKey: typeof row.deepseekApiKey === 'string' ? row.deepseekApiKey : undefined,
    clearDeepseekApiKey: row.clearDeepseekApiKey === true,
  };
}

/**
 * 合并官方 DeepSeek 密钥
 */
export function applyDeepseekKey(
  snapshot: ModelSnapshot,
  input: unknown,
): SnapshotOk | ApplyFailure {
  const parsed = parseDeepseekInput(input);
  if ('ok' in parsed) return parsed;
  return {
    ok: true,
    snapshot: {
      ...snapshot,
      deepseekApiKey: mergeSecret(
        snapshot.deepseekApiKey,
        parsed.deepseekApiKey,
        parsed.clearDeepseekApiKey,
      ),
    },
  };
}

function parseProviderInput(input: unknown): ProviderUpsertInput | ApplyFailure {
  if (input == null || typeof input !== 'object') {
    return { ok: false, error: MODEL_PROFILE_ERRORS.invalidBody };
  }
  const row = input as Record<string, unknown>;
  const kind = parseKind(row.kind);
  if (!kind) return { ok: false, error: MODEL_PROFILE_ERRORS.kind };
  if (!Array.isArray(row.models)) return { ok: false, error: MODEL_PROFILE_ERRORS.invalidBody };
  const protocol = parseProtocol(row.protocol);
  if (!protocol) return { ok: false, error: MODEL_PROFILE_ERRORS.protocol };
  const providerId = typeof row.providerId === 'string' ? row.providerId.trim() : '';
  if (!providerId) return { ok: false, error: MODEL_PROFILE_ERRORS.providerId };
  const baseUrl = typeof row.baseUrl === 'string' ? row.baseUrl.trim() : '';
  return {
    kind,
    providerId,
    displayName: typeof row.displayName === 'string' ? row.displayName : undefined,
    protocol,
    baseUrl,
    models: row.models as ModelEntryInput[],
    reasoningEfforts: row.reasoningEfforts as ReasoningEffortLevel[] | undefined,
    apiKey: typeof row.apiKey === 'string' ? row.apiKey : undefined,
    clearApiKey: row.clearApiKey === true,
  };
}

/**
 * 校验并 upsert 一条提供商（替换同 providerId）
 */
export function applyProviderUpsert(
  snapshot: ModelSnapshot,
  input: unknown,
  ctx: ApplyContext,
): SnapshotOk | ApplyFailure {
  const parsed = parseProviderInput(input);
  if ('ok' in parsed) return parsed;

  const { providerId, kind } = parsed;
  if (!PROVIDER_ID.test(providerId)) {
    return { ok: false, error: MODEL_PROFILE_ERRORS.providerId };
  }
  if (kind === 'custom' && ctx.catalogProviderIds.includes(providerId)) {
    return { ok: false, error: MODEL_PROFILE_ERRORS.catalogIdTaken };
  }

  const protocol = parsed.protocol;
  const baseUrl = parsed.baseUrl;
  if (!baseUrl) return { ok: false, error: MODEL_PROFILE_ERRORS.baseUrl };

  const defaultInputTypes = kind === 'custom';
  let models = normalizeModels(parsed.models, defaultInputTypes);
  if ('ok' in models) return models;

  const legacyReasoning = normalizeReasoningEfforts(parsed.reasoningEfforts);
  if (legacyReasoning != null && typeof legacyReasoning === 'object' && 'ok' in legacyReasoning) {
    return legacyReasoning;
  }
  if (!models.some((m) => m.reasoningEfforts?.length) && legacyReasoning) {
    models = models.map((m) => ({ ...m, reasoningEfforts: legacyReasoning }));
  }

  let displayName = typeof parsed.displayName === 'string' ? parsed.displayName.trim() : '';
  if (kind === 'catalog') {
    if (!displayName) return { ok: false, error: MODEL_PROFILE_ERRORS.displayName };
  } else if (!displayName) {
    displayName = providerId;
  }

  const prev = snapshot.providers.find((p) => p.providerId === providerId);
  const apiKey = mergeSecret(prev?.apiKey ?? null, parsed.apiKey, parsed.clearApiKey);
  const apiKeyEnv = prev?.apiKeyEnv ?? deriveApiKeyEnv(providerId);
  if (!prev) {
    const envConflict = validateApiKeyEnvConflict(snapshot, providerId, apiKeyEnv);
    if (envConflict) return envConflict;
  }

  const now = new Date();
  const saved: SavedProviderRow = {
    id: prev?.id ?? uuidv7(),
    createdAt: prev?.createdAt ?? now,
    kind,
    providerId,
    displayName,
    protocol,
    baseUrl,
    apiKeyEnv,
    apiKey,
    models,
  };

  const idx = snapshot.providers.findIndex((p) => p.providerId === providerId);
  const providers =
    idx >= 0
      ? snapshot.providers.map((p, i) => (i === idx ? saved : p))
      : [...snapshot.providers, saved];

  return { ok: true, snapshot: { ...snapshot, providers } };
}

/**
 * 校验默认模型三字段与快照内提供商/模型/档位
 */
export function validateDefaultModel(
  snapshot: ModelSnapshot,
  input: unknown,
): { ok: true; value: DefaultModelSelection } | ApplyFailure {
  if (input == null || typeof input !== 'object') {
    return { ok: false, error: MODEL_PROFILE_ERRORS.defaultModelFields };
  }
  const row = input as Record<string, unknown>;
  const provider = typeof row.provider === 'string' ? row.provider.trim() : '';
  const model = typeof row.model === 'string' ? row.model.trim() : '';
  const reasoningEffort = typeof row.reasoningEffort === 'string' ? row.reasoningEffort.trim() : '';
  if (!provider || !model || !reasoningEffort) {
    return { ok: false, error: MODEL_PROFILE_ERRORS.defaultModelFields };
  }

  const saved = snapshot.providers.find((p) => p.providerId === provider);
  if (!saved) {
    return { ok: false, error: MODEL_PROFILE_ERRORS.defaultModelCombo };
  }
  const hydrated = hydrateProviderReasoning(saved);
  const modelEntry = hydrated.models.find((m) => m.id === model);
  if (!modelEntry) {
    return { ok: false, error: MODEL_PROFILE_ERRORS.defaultModelCombo };
  }
  const efforts = modelEntry.reasoningEfforts;
  if (!efforts?.length) {
    return { ok: false, error: MODEL_PROFILE_ERRORS.defaultModelReasoning };
  }
  if (!efforts.some((e) => e.level === reasoningEffort)) {
    return { ok: false, error: MODEL_PROFILE_ERRORS.defaultModelReasoning };
  }
  return { ok: true, value: { provider, model, reasoningEffort } };
}

/**
 * 删除一条已保存提供商
 */
export function applyProviderDelete(
  snapshot: ModelSnapshot,
  providerId: string,
): SnapshotOk | ApplyFailure {
  const id = providerId.trim();
  if (!snapshot.providers.some((p) => p.providerId === id)) {
    return { ok: false, error: MODEL_PROFILE_ERRORS.providerNotFound };
  }
  return {
    ok: true,
    snapshot: {
      ...snapshot,
      providers: snapshot.providers.filter((p) => p.providerId !== id),
    },
  };
}
