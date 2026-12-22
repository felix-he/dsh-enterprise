/**
 * @file 预设提供商目录接口契约
 * @desc 一行一个提供商。id 为内部编号；providerId 是页面上可改的唯一编号。
 * @author felix-he
 */
import { api } from '@/api';

export type ProviderProtocol = 'openai-completions' | 'openai-responses' | 'anthropic-messages';

export interface CatalogEndpoint {
  protocol: ProviderProtocol;
  baseUrl: string;
}

export interface CatalogProviderInput {
  providerId: string;
  displayName: string;
  endpoints: CatalogEndpoint[];
}

export interface CatalogProviderRow extends CatalogProviderInput {
  id: string;
  updatedAt: string;
}

export function listProviderCatalog(signal?: AbortSignal) {
  return api<{ providers: CatalogProviderRow[] }>('/api/admin/provider-catalog', { signal });
}

export function createProviderCatalog(input: CatalogProviderInput) {
  return api<CatalogProviderRow>('/api/admin/provider-catalog', { method: 'POST', body: input });
}

export function updateProviderCatalog(id: string, input: CatalogProviderInput) {
  return api<CatalogProviderRow>(`/api/admin/provider-catalog/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: input,
  });
}

export function deleteProviderCatalog(id: string) {
  return api<{ ok: true }>(`/api/admin/provider-catalog/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}
