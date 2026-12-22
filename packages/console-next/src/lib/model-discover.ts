/**
 * @file 模型列表探测（浏览器）
 * @desc 列表解析与 server discover 同算法；表单密钥走服务端一次性代发（§4.4 白名单），非通用代理。
 * @author felix-he
 */
import { ApiError } from '@/api';
import type { ProviderProtocol } from '@/contracts/provider-catalog';

import type { DiscoveredModelPayload } from './discovered-model';
import { PROVIDER_PROTOCOL_VALUES } from './provider-catalog-form';

export const DISCOVER_ERRORS = {
  invalidBody: '模型文档格式无效',
  protocol: 'API 协议无效',
  baseUrl: 'Base URL 不能为空',
  noKey: 'API 密钥未保存',
  failed: '获取模型列表失败',
} as const;

export const DISCOVER_FORM_ERRORS = {
  needApiKey: '请输入 API 密钥',
  needApiKeyOrManual: '请填写 API 密钥，或手填模型 id',
} as const;

export type DiscoverFetcher = typeof fetch;

export interface DiscoverContext {
  creating: boolean;
  providerId?: string;
  apiKeySaved: boolean;
  protocol: string;
  baseUrl: string;
  apiKey: string;
}

export type DiscoverPlan =
  | { ok: false; error: string }
  | { ok: true; mode: 'server-key'; protocol: ProviderProtocol; baseUrl: string; apiKey: string }
  | {
      ok: true;
      mode: 'server';
      providerId: string;
      protocol: ProviderProtocol;
      baseUrl: string;
    };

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

function idFromItem(item: unknown): string | null {
  if (item == null || typeof item !== 'object') return null;
  const row = item as Record<string, unknown>;
  if (typeof row.id === 'string' && row.id.trim()) return row.id.trim();
  if (typeof row.model === 'string' && row.model.trim()) return row.model.trim();
  return null;
}

/** 解析 OpenAI / Anthropic 常见列表 JSON，仅输出模型 id */
export function parseModelListIds(body: unknown): string[] | null {
  if (body == null || typeof body !== 'object') return null;
  const root = body as Record<string, unknown>;
  const ids: string[] = [];

  if (Array.isArray(root.data)) {
    for (const item of root.data) {
      const id = idFromItem(item);
      if (id) ids.push(id);
    }
  } else if (Array.isArray(root.models)) {
    for (const item of root.models) {
      const id = idFromItem(item);
      if (id) ids.push(id);
    }
  } else if (
    root.models != null &&
    typeof root.models === 'object' &&
    !Array.isArray(root.models)
  ) {
    for (const key of Object.keys(root.models as object)) {
      if (key.trim()) ids.push(key.trim());
    }
  }

  if (ids.length === 0) return null;
  return [...new Set(ids)];
}

function parseProtocol(value: string): ProviderProtocol | null {
  if (!(PROVIDER_PROTOCOL_VALUES as readonly string[]).includes(value)) return null;
  return value as ProviderProtocol;
}

/** 是否可探测及走浏览器或服务端路径 */
export function canStartDiscover(ctx: DiscoverContext): DiscoverPlan {
  const protocol = parseProtocol(ctx.protocol.trim());
  if (!protocol) return { ok: false, error: DISCOVER_ERRORS.protocol };
  const baseUrl = ctx.baseUrl.trim();
  if (!baseUrl) return { ok: false, error: DISCOVER_ERRORS.baseUrl };
  const apiKey = ctx.apiKey.trim();

  if (ctx.creating) {
    if (!apiKey) return { ok: false, error: DISCOVER_FORM_ERRORS.needApiKey };
    return { ok: true, mode: 'server-key', protocol, baseUrl, apiKey };
  }

  if (apiKey) {
    return { ok: true, mode: 'server-key', protocol, baseUrl, apiKey };
  }

  if (ctx.apiKeySaved && ctx.providerId) {
    return { ok: true, mode: 'server', providerId: ctx.providerId, protocol, baseUrl };
  }

  return { ok: false, error: DISCOVER_FORM_ERRORS.needApiKeyOrManual };
}

/**
 * 管理员浏览器按表单协议、地址、密钥直连列表端点
 */
export async function discoverModelsInBrowser(
  protocol: ProviderProtocol,
  baseUrl: string,
  apiKey: string,
  fetchImpl: DiscoverFetcher = fetch,
): Promise<{ ok: true; modelIds: string[] } | { ok: false; error: string }> {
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
  const modelIds = parseModelListIds(json);
  if (!modelIds) return { ok: false, error: DISCOVER_ERRORS.failed };
  return { ok: true, modelIds };
}

export type DiscoverServerFn = (
  providerId: string,
  body: { protocol: ProviderProtocol; baseUrl: string },
) => Promise<{ models: DiscoveredModelPayload[] }>;

export type DiscoverServerWithKeyFn = (body: {
  protocol: ProviderProtocol;
  baseUrl: string;
  apiKey: string;
}) => Promise<{ models: DiscoveredModelPayload[] }>;

/**
 * 按 canStartDiscover 的分支执行服务端探测
 */
export async function resolveDiscoverModelIds(
  plan: DiscoverPlan,
  deps?: {
    fetchImpl?: DiscoverFetcher;
    discoverOnServer?: DiscoverServerFn;
    discoverWithKey?: DiscoverServerWithKeyFn;
  },
): Promise<{ ok: true; models: DiscoveredModelPayload[] } | { ok: false; error: string }> {
  if (!plan.ok) return plan;
  if (plan.mode === 'server-key') {
    const discoverWithKey = deps?.discoverWithKey;
    if (!discoverWithKey) {
      return { ok: false, error: DISCOVER_ERRORS.failed };
    }
    try {
      const res = await discoverWithKey({
        protocol: plan.protocol,
        baseUrl: plan.baseUrl,
        apiKey: plan.apiKey,
      });
      return { ok: true, models: res.models };
    } catch (error) {
      const msg = error instanceof ApiError ? error.message : DISCOVER_ERRORS.failed;
      return { ok: false, error: msg };
    }
  }
  const discoverOnServer = deps?.discoverOnServer;
  if (!discoverOnServer) {
    return { ok: false, error: DISCOVER_ERRORS.failed };
  }
  try {
    const res = await discoverOnServer(plan.providerId, {
      protocol: plan.protocol,
      baseUrl: plan.baseUrl,
    });
    return { ok: true, models: res.models };
  } catch (error) {
    const msg = error instanceof ApiError ? error.message : DISCOVER_ERRORS.failed;
    return { ok: false, error: msg };
  }
}
