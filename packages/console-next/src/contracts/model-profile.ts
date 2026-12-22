/**
 * @file 模型配置管理接口契约
 * @desc 与 packages/server/src/model-profile/routes.ts 对齐。管理员读取不含密钥明文；
 *   登录下发 GET /api/model-profile 含明文，仅限壳 sync，控制台不得调用。
 * @author felix-he
 */
import { api } from '@/api';

export interface DeepseekApiKeyStatus {
  saved: boolean;
}

export type DeepseekApiKeyPutBody = {
  deepseekApiKey?: string;
};

export function getDeepseekApiKeyStatus(signal?: AbortSignal) {
  return api<DeepseekApiKeyStatus>('/api/admin/model-profile/deepseek-api-key', { signal });
}

export function putDeepseekApiKey(body: DeepseekApiKeyPutBody) {
  return api<DeepseekApiKeyStatus>('/api/admin/model-profile/deepseek-api-key', {
    method: 'PUT',
    body,
  });
}

export function clearDeepseekApiKey() {
  return api<DeepseekApiKeyStatus>('/api/admin/model-profile/deepseek-api-key', {
    method: 'DELETE',
  });
}

export interface DefaultModelSelection {
  provider: string;
  model: string;
  reasoningEffort: string;
}

export function getDefaultModel(signal?: AbortSignal) {
  return api<{ defaultModel: DefaultModelSelection | null }>(
    '/api/admin/model-profile/default-model',
    { signal },
  );
}

export function putDefaultModel(body: DefaultModelSelection) {
  return api<DefaultModelSelection>('/api/admin/model-profile/default-model', {
    method: 'PUT',
    body,
  });
}

export function deleteDefaultModel() {
  return api<{ defaultModel: null }>('/api/admin/model-profile/default-model', {
    method: 'DELETE',
  });
}
