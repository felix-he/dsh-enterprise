/**
 * @file 监督进程 HTTP 客户端
 * @desc 控制面经同一 CLOUD_HOST_TOKEN 调用回环命令面；fetch 可注入供路由测试隔离。
 * @author felix-he
 */
import type { CloudHomeMaterializePayload } from '@dsh-enterprise/shared';
import type { RuntimePreparationStatus } from '../runtime/preparation.js';
import type {
  ApprovedRuntimeView,
  CloudHomeProvisionResult,
  CloudHomeInstalledPluginsView,
  CloudHomeView,
} from '../homes/types.js';

export class CloudHostRequestError extends Error {
  /** 携带 HTTP 状态与错误码 */
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

export interface CloudPluginActionDirect {
  mode: 'direct';
  operation: 'install' | 'remove';
  entryName: string;
  packageName: string;
}

export interface CloudHostClient {
  provision(username: string): Promise<CloudHomeProvisionResult>;
  stop(username: string): Promise<CloudHomeView>;
  start(username: string): Promise<CloudHomeView>;
  get(username: string): Promise<CloudHomeView | null>;
  list(): Promise<CloudHomeView[]>;
  getApprovedRuntime(): Promise<ApprovedRuntimeView>;
  listRuntimePreparations(
    versions: string[],
    artifactSha256: string | null,
  ): Promise<{ preparations: RuntimePreparationView[] }>;
  retryRuntimePreparation(version: string): Promise<{ ok: true }>;
  approveRuntime(
    desktopVersion: string,
    artifactSha256: string | null,
  ): Promise<ApprovedRuntimeView>;
  materialize(username: string, payload: CloudHomeMaterializePayload): Promise<CloudHomeView>;
  getEntry(username: string): Promise<{ url: string } | null>;
  pluginAction(
    username: string,
    body: CloudPluginActionDirect | { nonce: string },
  ): Promise<CloudHomeView>;
  sweepUnpublishedPlugin(packageName: string, version: string): Promise<void>;
  listInstalledPlugins(username: string): Promise<CloudHomeInstalledPluginsView>;
}

export interface CloudHostClientOptions {
  baseUrl: string;
  token: string;
  fetchImpl?: typeof fetch;
}

/** 解析 JSON 并在非 2xx 时抛出 CloudHostRequestError */
async function readJson<T>(res: Response): Promise<T> {
  const body = (await res.json()) as T;
  if (!res.ok) {
    const err = body as { error?: string };
    const code = err.error || `cloud-host ${res.status}`;
    throw new CloudHostRequestError(res.status, code);
  }
  return body;
}

/**
 * 创建监督进程客户端
 */
export function createCloudHostClient(options: CloudHostClientOptions): CloudHostClient {
  const fetchImpl = options.fetchImpl ?? fetch;
  const auth = { authorization: `Bearer ${options.token}` };

  /** 拼出相对路径的完整请求 URL */
  const url = (path: string) => `${options.baseUrl.replace(/\/$/, '')}${path}`;

  return {
    /** POST 开通云 home */
    async provision(username) {
      const res = await fetchImpl(url(`/homes/${encodeURIComponent(username)}/provision`), {
        method: 'POST',
        headers: { ...auth },
      });
      return readJson<CloudHomeProvisionResult>(res);
    },
    /** POST 停用云 home */
    async stop(username) {
      const res = await fetchImpl(url(`/homes/${encodeURIComponent(username)}/stop`), {
        method: 'POST',
        headers: { ...auth },
      });
      return readJson<CloudHomeView>(res);
    },
    /** POST 拉起云 home */
    async start(username) {
      const res = await fetchImpl(url(`/homes/${encodeURIComponent(username)}/start`), {
        method: 'POST',
        headers: { ...auth },
      });
      return readJson<CloudHomeView>(res);
    },
    /** GET 单个 home；404 返回 null */
    async get(username) {
      const res = await fetchImpl(url(`/homes/${encodeURIComponent(username)}`), {
        headers: { ...auth },
      });
      if (res.status === 404) return null;
      return readJson<CloudHomeView>(res);
    },
    /** GET 全部 home 列表 */
    async list() {
      const res = await fetchImpl(url('/homes'), { headers: { ...auth } });
      return readJson<CloudHomeView[]>(res);
    },
    /** GET 已批准桌面运行时 */
    async getApprovedRuntime() {
      const res = await fetchImpl(url('/runtime'), { headers: { ...auth } });
      return readJson<ApprovedRuntimeView>(res);
    },
    /** 查询已发布版本在当前装配包下的准备状态。 */
    async listRuntimePreparations(versions, artifactSha256) {
      const res = await fetchImpl(url('/runtime/preparations/status'), {
        method: 'POST',
        headers: { ...auth, 'content-type': 'application/json' },
        body: JSON.stringify({ versions, artifactSha256 }),
      });
      return readJson<{ preparations: RuntimePreparationView[] }>(res);
    },
    async retryRuntimePreparation(version) {
      const res = await fetchImpl(
        url('/runtime/preparations/' + encodeURIComponent(version) + '/retry'),
        {
          method: 'POST',
          headers: { ...auth },
        },
      );
      return readJson<{ ok: true }>(res);
    },
    /** POST 批准桌面运行时版本 */
    async approveRuntime(desktopVersion, artifactSha256) {
      const res = await fetchImpl(url('/runtime/approve'), {
        method: 'POST',
        headers: { ...auth, 'content-type': 'application/json' },
        body: JSON.stringify({ desktopVersion, artifactSha256 }),
      });
      return readJson<ApprovedRuntimeView>(res);
    },
    /** POST 物化 home */
    async materialize(username, payload) {
      const res = await fetchImpl(url(`/homes/${encodeURIComponent(username)}/materialize`), {
        method: 'POST',
        headers: { ...auth, 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      return readJson<CloudHomeView>(res);
    },
    /** GET 浏览器入口 URL */
    async getEntry(username) {
      const res = await fetchImpl(url(`/homes/${encodeURIComponent(username)}/entry`), {
        headers: { ...auth },
      });
      if (res.status === 404) return null;
      return readJson<{ url: string }>(res);
    },
    /** POST 插件装卸 */
    async pluginAction(username, body) {
      const res = await fetchImpl(url(`/homes/${encodeURIComponent(username)}/plugin-action`), {
        method: 'POST',
        headers: { ...auth, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return readJson<CloudHomeView>(res);
    },
    /** POST 下架后清扫已装同名版本 */
    async sweepUnpublishedPlugin(packageName, version) {
      const res = await fetchImpl(url('/plugins/unpublish-sweep'), {
        method: 'POST',
        headers: { ...auth, 'content-type': 'application/json' },
        body: JSON.stringify({ packageName, version }),
      });
      await readJson<{ ok: true }>(res);
    },
    /** GET 已装 web 插件列表 */
    async listInstalledPlugins(username) {
      const res = await fetchImpl(url(`/homes/${encodeURIComponent(username)}/plugins`), {
        headers: { ...auth },
      });
      return readJson<CloudHomeInstalledPluginsView>(res);
    },
  };
}

type RuntimePreparationView = { desktopVersion: string } & RuntimePreparationStatus;
