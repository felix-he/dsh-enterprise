/**
 * @file 已保存模型提供商接口契约
 * @desc 与 packages/server/src/model-profile/routes.ts 管理员列表/单条写入对齐；不含密钥明文。
 * @author felix-he
 */
import { api } from '@/api';

import type { ProviderProtocol } from './provider-catalog';

export type ProviderKind = 'catalog' | 'custom';

export type InputType = 'text' | 'image';

export interface AdminModelEntry {
  id: string;
  displayName?: string;
  contextWindow?: number;
  maxOutput?: number;
  inputTypes: InputType[];
  reasoningEfforts?: AdminReasoningEffort[];
}

export interface AdminReasoningEffort {
  level: string;
  sendValue?: string;
}

/** GET /api/admin/model-providers 单行 */
export interface AdminSavedProvider {
  kind: ProviderKind;
  providerId: string;
  displayName: string;
  protocol: ProviderProtocol;
  baseUrl: string;
  apiKeyEnv: string;
  apiKeySaved: boolean;
  models: AdminModelEntry[];
  /** @deprecated 旧数据；新数据在各 model.reasoningEfforts */
  reasoningEfforts?: AdminReasoningEffort[];
}

export interface ModelEntryInput {
  id: string;
  displayName?: string;
  contextWindow?: number;
  maxOutput?: number;
  inputTypes?: InputType[];
  reasoningEfforts?: AdminReasoningEffort[];
}

export type UpsertProviderBody = {
  kind: ProviderKind;
  providerId: string;
  displayName?: string;
  protocol: ProviderProtocol;
  baseUrl: string;
  models: ModelEntryInput[];
  reasoningEfforts?: AdminReasoningEffort[];
  apiKey?: string;
  clearApiKey?: boolean;
};

export function listModelProviders(signal?: AbortSignal) {
  return api<{ providers: AdminSavedProvider[] }>('/api/admin/model-providers', { signal });
}

export function createModelProvider(body: UpsertProviderBody) {
  return api<AdminSavedProvider>('/api/admin/model-providers', { method: 'POST', body });
}

export function updateModelProvider(providerId: string, body: UpsertProviderBody) {
  return api<AdminSavedProvider>(`/api/admin/model-providers/${encodeURIComponent(providerId)}`, {
    method: 'PUT',
    body,
  });
}

export function deleteModelProvider(providerId: string) {
  return api<{ ok: true }>(`/api/admin/model-providers/${encodeURIComponent(providerId)}`, {
    method: 'DELETE',
  });
}

export interface DiscoveredModelResponse {
  id: string;
  displayName?: string;
  contextWindow?: number;
  maxOutput?: number;
  inputTypes: InputType[];
  reasoningEfforts?: AdminReasoningEffort[];
}

export function discoverModelProviders(
  providerId: string,
  body: { protocol: ProviderProtocol; baseUrl: string },
  signal?: AbortSignal,
) {
  return api<{ models: DiscoveredModelResponse[] }>(
    `/api/admin/model-providers/${encodeURIComponent(providerId)}/discover-models`,
    { method: 'POST', body, signal },
  );
}

/** 新增或编辑时表单中的密钥代发列表查询（避免浏览器 CORS）；密钥仅用于本次请求 */
export function discoverModelProvidersWithKey(
  body: { protocol: ProviderProtocol; baseUrl: string; apiKey: string },
  signal?: AbortSignal,
) {
  return api<{ models: DiscoveredModelResponse[] }>('/api/admin/model-providers/discover-models', {
    method: 'POST',
    body,
    signal,
  });
}
