/**
 * @file 模型列表探测
 * @desc 固定列表端点代发一次；解析 data / models 常见体；响应与错误不含密钥。
 * @author felix-he
 */
import { PROVIDER_PROTOCOLS, type ProviderProtocol } from '../provider-catalog/types.js';
import { parseModelList, type DiscoveredModel } from './discover-parse.js';

export const DISCOVER_ERRORS = {
  invalidBody: '模型文档格式无效',
  protocol: 'API 协议无效',
  baseUrl: 'Base URL 不能为空',
  noKey: 'API 密钥未保存',
  failed: '获取模型列表失败',
} as const;

export type DiscoverFetcher = typeof fetch;

function trimBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '');
}

/** 白名单：仅协议映射的 models 列表路径 */
export function buildDiscoverRequest(
  protocol: ProviderProtocol,
  baseUrl: string,
  apiKey: string,
): { url: string; headers: Record<string, string> } {
  const base = trimBaseUrl(baseUrl);
  if (protocol === 'anthropic-messages') {
    const root = base.endsWith('/v1') ? base : `${base}/v1`;
    return {
      url: `${root}/models`,
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
    };
  }
  return {
    url: `${base}/models`,
    headers: { Authorization: `Bearer ${apiKey}` },
  };
}

export type { DiscoveredModel } from './discover-parse.js';
export { parseModelList, parseModelListIds } from './discover-parse.js';

function parseProtocol(value: unknown): ProviderProtocol | null {
  if (typeof value !== 'string') return null;
  return (PROVIDER_PROTOCOLS as readonly string[]).includes(value)
    ? (value as ProviderProtocol)
    : null;
}

/**
 * 服务端探测：代发一次列表查询
 */
export async function discoverModelIds(
  input: unknown,
  apiKey: string | null,
  fetchImpl: DiscoverFetcher = fetch,
): Promise<{ ok: true; models: DiscoveredModel[] } | { ok: false; error: string }> {
  if (input == null || typeof input !== 'object') {
    return { ok: false, error: DISCOVER_ERRORS.invalidBody };
  }
  const row = input as Record<string, unknown>;
  const protocol = parseProtocol(row.protocol);
  if (!protocol) return { ok: false, error: DISCOVER_ERRORS.protocol };
  const baseUrl = typeof row.baseUrl === 'string' ? row.baseUrl.trim() : '';
  if (!baseUrl) return { ok: false, error: DISCOVER_ERRORS.baseUrl };
  if (!apiKey) return { ok: false, error: DISCOVER_ERRORS.noKey };

  const { url, headers } = buildDiscoverRequest(protocol, baseUrl, apiKey);
  let res: Response;
  try {
    res = await fetchImpl(url, { method: 'GET', headers });
  } catch {
    return { ok: false, error: DISCOVER_ERRORS.failed };
  }
  if (!res.ok) return { ok: false, error: DISCOVER_ERRORS.failed };

  let json: unknown;
  try {
    json = await res.json();
  } catch {
    return { ok: false, error: DISCOVER_ERRORS.failed };
  }
  const models = parseModelList(json);
  if (!models) return { ok: false, error: DISCOVER_ERRORS.failed };
  return { ok: true, models };
}
