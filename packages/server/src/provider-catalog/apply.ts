/**
 * @file 单条预设提供商校验
 * @desc 拒绝密钥、apiKeyEnv 和模型。同一条内协议与地址的组合不可重复。
 * @author felix-he
 */
import {
  PROVIDER_PROTOCOLS,
  type CatalogEndpoint,
  type CatalogProviderInput,
  type ProviderProtocol,
} from './types.js';

const PROVIDER_ID = /^[a-z0-9-]+$/;

/** 稳定校验文案（与单测逐字对齐） */
export const CATALOG_ERRORS = {
  providerId: '提供商 id 须为小写字母、数字或连字符',
  providerIdTaken: '提供商 id 已存在',
  displayName: '显示名不能为空',
  endpointRequired: '每个提供商至少保留一组 API 协议与地址',
  baseUrl: 'API 地址不能为空',
  protocol: 'API 协议无效',
  endpointDup: '同一提供商内协议与地址不能重复',
  modelField: '提供商目录不能包含模型',
  secretField: '目录文档不能包含密钥或 apiKeyEnv',
  notFound: '提供商不存在',
} as const;

type ApplyFailure = { ok: false; error: string };
type ApplySuccess = { ok: true; input: CatalogProviderInput };

const FORBIDDEN_KEYS = new Set([
  'apiKey',
  'apiKeyEnv',
  'secret',
  'password',
  'key',
  'models',
  'model',
]);

function forbiddenKind(value: unknown): 'secret' | 'model' | null {
  if (value == null || typeof value !== 'object') return null;
  for (const [name, child] of Object.entries(value as Record<string, unknown>)) {
    if (name === 'models' || name === 'model') return 'model';
    if (FORBIDDEN_KEYS.has(name)) return 'secret';
    const nested = Array.isArray(child)
      ? child.map(forbiddenKind).find((hit) => hit != null)
      : forbiddenKind(child);
    if (nested) return nested;
  }
  return null;
}

function normalizeEndpoint(raw: unknown): CatalogEndpoint | ApplyFailure {
  if (raw == null || typeof raw !== 'object') return { ok: false, error: CATALOG_ERRORS.protocol };
  const row = raw as Record<string, unknown>;
  const protocol = row.protocol;
  if (
    typeof protocol !== 'string' ||
    !(PROVIDER_PROTOCOLS as readonly string[]).includes(protocol)
  ) {
    return { ok: false, error: CATALOG_ERRORS.protocol };
  }
  const baseUrl = typeof row.baseUrl === 'string' ? row.baseUrl.trim() : '';
  if (!baseUrl) return { ok: false, error: CATALOG_ERRORS.baseUrl };
  return { protocol: protocol as ProviderProtocol, baseUrl };
}

/**
 * 校验一条提供商
 * @param input 创建或更新的请求体
 */
export function applyCatalogProvider(input: unknown): ApplySuccess | ApplyFailure {
  const forbidden = forbiddenKind(input);
  if (forbidden === 'model') return { ok: false, error: CATALOG_ERRORS.modelField };
  if (forbidden === 'secret') return { ok: false, error: CATALOG_ERRORS.secretField };
  if (input == null || typeof input !== 'object')
    return { ok: false, error: CATALOG_ERRORS.providerId };

  const row = input as Record<string, unknown>;
  const providerId = typeof row.providerId === 'string' ? row.providerId.trim() : '';
  if (!providerId || !PROVIDER_ID.test(providerId)) {
    return { ok: false, error: CATALOG_ERRORS.providerId };
  }
  const displayName = typeof row.displayName === 'string' ? row.displayName.trim() : '';
  if (!displayName) return { ok: false, error: CATALOG_ERRORS.displayName };

  if (!Array.isArray(row.endpoints) || row.endpoints.length === 0) {
    return { ok: false, error: CATALOG_ERRORS.endpointRequired };
  }
  const endpoints: CatalogEndpoint[] = [];
  const seen = new Set<string>();
  for (const item of row.endpoints) {
    const parsed = normalizeEndpoint(item);
    if ('ok' in parsed) return parsed;
    const key = `${parsed.protocol}\n${parsed.baseUrl}`;
    if (seen.has(key)) return { ok: false, error: CATALOG_ERRORS.endpointDup };
    seen.add(key);
    endpoints.push(parsed);
  }
  return { ok: true, input: { providerId, displayName, endpoints } };
}
