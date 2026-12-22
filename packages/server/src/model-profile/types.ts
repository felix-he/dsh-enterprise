/**
 * @file 模型配置快照与下发文档类型
 * @desc 治理真源为 ModelSnapshot（官方密钥 + 已保存提供商行）；assembleProfile 产出 SyncProfileDocument。
 * @author felix-he
 */
import type { ProviderProtocol } from '../provider-catalog/types.js';

export type { ProviderProtocol };

export const PROVIDER_KINDS = ['catalog', 'custom'] as const;
export type ProviderKind = (typeof PROVIDER_KINDS)[number];

export const INPUT_TYPES = ['text', 'image'] as const;
export type InputType = (typeof INPUT_TYPES)[number];

export interface ModelEntry {
  id: string;
  displayName?: string;
  contextWindow?: number;
  maxOutput?: number;
  inputTypes: InputType[];
  reasoningEfforts?: ReasoningEffortLevel[];
}

export interface ReasoningEffortLevel {
  level: string;
  sendValue?: string;
}

/** 库内一行已保存提供商；推理映射在 models 内，reasoningEfforts 列仅兼容旧数据 */
export interface SavedProviderRow {
  id: string;
  createdAt: Date;
  kind: ProviderKind;
  providerId: string;
  displayName: string;
  protocol: ProviderProtocol;
  baseUrl: string;
  apiKeyEnv: string;
  apiKey: string | null;
  models: ModelEntry[];
  reasoningEfforts?: ReasoningEffortLevel[];
}

/** 治理端内存/持久化快照（model-profile store 读写目标形状） */
export interface ModelSnapshot {
  deepseekApiKey: string | null;
  providers: SavedProviderRow[];
}

/** 落盘与 GET /api/model-profile 使用的组装结果 */
export interface SyncProvider {
  providerId: string;
  displayName: string;
  protocol: ProviderProtocol;
  baseUrl: string;
  apiKeyEnv: string;
  apiKey: string | null;
  models: ModelEntry[];
}

export interface DefaultModelSelection {
  provider: string;
  model: string;
  reasoningEffort: string;
}

export interface SyncProfileDocument {
  deepseekApiKey: string | null;
  catalogProviders: SyncProvider[];
  customProviders: SyncProvider[];
  defaultModel: DefaultModelSelection | null;
}

export interface ModelEntryInput {
  id: string;
  displayName?: string;
  contextWindow?: number;
  maxOutput?: number;
  inputTypes?: InputType[];
  reasoningEfforts?: ReasoningEffortLevel[];
}

/** 单条 POST/PUT 提供商 */
export interface ProviderUpsertInput {
  kind: ProviderKind;
  providerId: string;
  displayName?: string;
  protocol: ProviderProtocol;
  baseUrl: string;
  models: ModelEntryInput[];
  reasoningEfforts?: ReasoningEffortLevel[];
  apiKey?: string;
  clearApiKey?: boolean;
}

export interface DeepseekKeyInput {
  deepseekApiKey?: string;
  clearDeepseekApiKey?: boolean;
}

export interface ApplyContext {
  /** 保存当时提供商目录中的页面 id；仅 `kind=custom` 时不得占用 */
  catalogProviderIds: readonly string[];
}
