/**
 * @file 预设提供商目录类型
 * @desc 一行一个提供商。页面 id 可改且唯一；主键是内部 uuid。端点是协议与地址的数组。
 * @author felix-he
 */
export const PROVIDER_PROTOCOLS = [
  'openai-completions',
  'openai-responses',
  'anthropic-messages',
] as const;

export type ProviderProtocol = (typeof PROVIDER_PROTOCOLS)[number];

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
