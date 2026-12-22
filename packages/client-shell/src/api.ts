/**
 * @file 控制面 API 封装
 * @desc 基于 Node 内建 fetch 的控制面 HTTP 封装：统一注入会话头与面向用户的错误文案
 *   （ApiError.message 即用户可读文案），覆盖登录、权益清单、凭据换发、副本创建与流式下载。
 * @author felix-he
 */
import { createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ShellConfig, Session } from './config.js';

/** 控制面 API 错误：status 为 HTTP 状态码（调用方按 401/403 分支），message 为面向用户的可读文案 */
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
  }
}

/**
 * 统一请求通道：拼接 serverUrl 基址、注入 Bearer 会话头并解析 JSON 响应体
 * @param cfg 壳配置（提供 serverUrl 基址）
 * @param session 登录态；null 表示匿名请求
 * @param path API 路径（以 / 开头）
 * @param init 附加 fetch 参数（method/headers/body 等）
 * @returns 解析后的响应体 JSON
 * @throws ApiError 非 2xx 响应（message 优先取响应体 error 字段，缺失时回退统一文案）
 */
/** 面向员工的失败文案：保留服务端中文；英文状态码与无正文回退为统一句。 */
function userFacingMessage(
  status: number,
  bodyError: string | undefined,
  fallback: string,
): string {
  if (status === 401 && (bodyError == null || bodyError === 'unauthorized')) {
    return '登录已过期，请重新登录。';
  }
  if (bodyError && /[\u4e00-\u9fff]/.test(bodyError)) return bodyError;
  return fallback;
}

async function request<T>(
  cfg: ShellConfig,
  session: Session | null,
  path: string,
  init?: RequestInit,
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${cfg.serverUrl}${path}`, {
      ...init,
      headers: {
        ...(session ? { authorization: `Bearer ${session.token}` } : {}),
        ...(init?.headers ?? {}),
      },
    });
  } catch (err) {
    throw new ApiError(0, '无法连接企业服务器，请检查网络后重试。', { cause: err });
  }
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new ApiError(
      res.status,
      userFacingMessage(res.status, body.error, '请求失败，请稍后重试。'),
    );
  }
  return body;
}

/**
 * 企业认证登录
 * @param cfg 壳配置
 * @param username 用户名
 * @param password 密码
 * @returns 登录会话（token 与过期时间）
 */
export async function login(
  cfg: ShellConfig,
  username: string,
  password: string,
): Promise<{ token: string; expiresAt: string }> {
  return request(cfg, null, '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
}

export interface AuthMe {
  id: string;
  username: string;
  displayName: string | null;
  role: string;
}

/**
 * 当前登录账号摘要（无令牌）
 * @param cfg 壳配置
 * @param session 企业会话
 */
export async function fetchMe(
  cfg: ShellConfig,
  session: Session,
): Promise<Pick<AuthMe, 'username' | 'displayName'>> {
  const me = await request<AuthMe>(cfg, session, '/api/auth/me');
  return { username: me.username, displayName: me.displayName };
}

export interface EntitlementPreset {
  presetId: string;
  version: string;
  status: string;
  blockId: string;
  patch: string;
  bundle: { url: string | null; sha256: string; format: string };
}

export interface EntitlementCopy {
  copyId: string;
  displayName: string | null;
  sha256: string;
  version: string;
  blockId: string;
  patch: string;
  bundle: { url: string; sha256: string; format: string };
}

export interface Entitlement {
  format: string;
  specVersion: number;
  revision: number;
  issuedAt: string;
  userId: string;
  // artifact.desktopVersion（启动检测信号，向后兼容增补）：无发行物 / 清单缺失为 null
  artifact: {
    artifactId: string;
    version: string;
    manifestSha256: string;
    downloadUrl: string;
    desktopVersion: string | null;
  } | null;
  signingPublicKey: string;
  presets: EntitlementPreset[];
  copies?: EntitlementCopy[]; // 可选：兼容旧控制面（无副本域）
  // KB（已登录恒下发）：凭据本体不进清单；credentialRef + toolPatch.vaults（含 canWrite，可空）
  kb: {
    retrievalEndpoint: string;
    credentialRef: string;
    toolPatch: {
      endpoint: string;
      vaults: { vaultId: string; displayName: string; canWrite: boolean }[];
    };
  };
}

/**
 * 拉取权益清单
 * @param cfg 壳配置
 * @param session 登录会话
 * @returns 权益清单（发行物、preset、副本与 KB 授权）
 */
export async function fetchEntitlement(cfg: ShellConfig, session: Session): Promise<Entitlement> {
  return request<Entitlement>(cfg, session, '/api/entitlement');
}

export interface SyncProfileModel {
  id: string;
  displayName?: string;
  contextWindow?: number;
  maxOutput?: number;
  inputTypes?: ('text' | 'image')[];
  reasoningEfforts?: { level: string; sendValue?: string }[];
}

export interface SyncProfileProvider {
  providerId: string;
  displayName: string;
  protocol: 'openai-completions' | 'openai-responses' | 'anthropic-messages';
  baseUrl: string;
  apiKeyEnv: string;
  apiKey: string | null;
  models: SyncProfileModel[];
}

/** 登录下发：`GET /api/model-profile` 响应体（含密钥明文，仅 sync 落盘消费） */
export interface ModelProfileDocument {
  deepseekApiKey: string | null;
  catalogProviders: SyncProfileProvider[];
  customProviders: SyncProfileProvider[];
  defaultModel?: { provider: string; model: string; reasoningEffort: string } | null;
}

/**
 * 拉取模型配置下发文档（sync 落盘：patch 用户区 + refs）
 * @param cfg 壳配置
 * @param session 登录会话
 */
export async function fetchModelProfile(
  cfg: ShellConfig,
  session: Session,
): Promise<ModelProfileDocument> {
  return request<ModelProfileDocument>(cfg, session, '/api/model-profile');
}

/**
 * KCT 换发（短期凭据下发链路的铸造步）：Bearer EST 会话铸造 KB 短时凭据（vault 授权随铸造快照进 token）。
 * 明文 token 仅响应通道一次给出，服务端不落任何记录——壳侧同样不得回显/落日志（凭据纪律）
 * @param cfg 壳配置
 * @param session 登录会话
 * @returns 铸造出的 KCT（含过期时间与可用 vault 列表）
 */
export function mintKct(
  cfg: ShellConfig,
  session: Session,
): Promise<{
  token: string;
  expiresAt: string;
  vaults: { vaultId: string; displayName: string }[];
}> {
  return request(cfg, session, '/api/kb/credentials', { method: 'POST' });
}

/**
 * ENTERPRISE_SUBMIT 换发（专家发包通道短期凭据，KCT 同构纪律）：Bearer EST 会话铸造；
 * 明文 token 仅响应一次——壳侧不回显、不落日志（凭据纪律）。
 * 403 = 账号未开通提交权限（admin 白名单外），调用方按正常态静默跳过
 * @param cfg 壳配置
 * @param session 登录会话
 * @returns 短期发包凭据（token 与过期时间）
 */
export function mintSubmitCredential(
  cfg: ShellConfig,
  session: Session,
): Promise<{ token: string; expiresAt: string }> {
  return request(cfg, session, '/api/presets/submit-credentials', { method: 'POST' });
}

/**
 * ENTERPRISE_EXTENSION_SUBMIT 换发（插件市场提交通道短期凭据，KCT 同构纪律）：Bearer EST 会话铸造；
 * 明文 token 仅响应一次——壳侧不回显、不落日志（凭据纪律）。
 * 与 preset 铸造端点不同：本端点无门禁、全员可铸（不存在 403 无权限态）
 * @param cfg 壳配置
 * @param session 登录会话
 * @returns 短期插件市场提交凭据（token 与过期时间）
 */
export function mintExtensionSubmitCredential(
  cfg: ShellConfig,
  session: Session,
): Promise<{ token: string; expiresAt: string }> {
  return request(cfg, session, '/api/extensions/submit-credentials', { method: 'POST' });
}

/**
 * 创建个人副本（从最新 published 版本复制；幂等覆盖）
 * @param cfg 壳配置
 * @param session 登录会话
 * @param presetId 源专家 preset 的 ID
 * @returns 新建副本的 ID 与源版本信息
 */
export function createCopy(
  cfg: ShellConfig,
  session: Session,
  presetId: string,
): Promise<{ copyId: string; sourcePresetId: string; sourceVersion: string; sha256: string }> {
  return request(cfg, session, '/api/copies', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ presetId }),
  });
}

/**
 * 下载远端资源到本地文件（流式）
 * @param cfg 壳配置
 * @param session 登录会话
 * @param path 下载路径（以 / 开头）
 * @param destPath 目标文件本地路径
 * @throws ApiError 非 2xx 响应或响应无 body
 */
export async function download(
  cfg: ShellConfig,
  session: Session,
  path: string,
  destPath: string,
): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${cfg.serverUrl}${path}`, {
      headers: { authorization: `Bearer ${session.token}` },
    });
  } catch (err) {
    throw new ApiError(0, '下载失败，请检查网络后重试。', { cause: err });
  }
  if (!res.ok || !res.body) {
    throw new ApiError(
      res.status,
      res.status === 401 ? '登录已过期，请重新登录。' : '下载失败，请检查网络后重试。',
    );
  }
  try {
    await pipeline(
      Readable.fromWeb(res.body as import('node:stream/web').ReadableStream),
      createWriteStream(destPath),
    );
  } catch (err) {
    throw new ApiError(0, '下载失败，请检查网络后重试。', { cause: err });
  }
}
