/**
 * @file 云 home 治理接口契约
 * @desc 与 server cloud-homes 管理路由对齐；响应不含渠道 token 与会话正文。
 * @author TraeCode
 */
import { api } from '@/api';

/** 云 home 进程可见状态 */
export type CloudHomeStatus = 'running' | 'stopped' | 'start-failed';

export type CloudHomeStartFailure =
  | 'no_approval'
  | 'cli_missing'
  | 'version_mismatch'
  | 'materialize_failed'
  | 'image_missing'
  | 'egress_failed'
  | 'run_failed'
  | 'boot_failed';

export interface CloudHomeView {
  username: string;
  port: number;
  status: CloudHomeStatus;
  entryReady: boolean;
  runningVersion: string | null;
  provisionedAt: string;
  updatedAt: string;
  startFailure?: CloudHomeStartFailure | null;
}

export type CloudHomeProvisionResult = CloudHomeView;

export interface ApprovedRuntimeView {
  desktopVersion: string | null;
}

export interface CloudHomeInstalledPlugin {
  name: string;
  version: string | null;
}

export interface CloudHomeInstalledPluginsView {
  plugins: CloudHomeInstalledPlugin[];
}

/** 管理员打开某账号云 home：官方入口 URL 与同站桥页地址 */
export interface CloudHomeAdminEntry {
  url: string;
  bridge: string;
}

/** 列举全部已开通云 home */
export function listCloudHomes(signal?: AbortSignal) {
  return api<CloudHomeView[]>('/api/admin/cloud-homes', { signal });
}

/** 读取监督进程已批准桌面运行时版本 */
export function getCloudApprovedRuntime(signal?: AbortSignal) {
  return api<ApprovedRuntimeView>('/api/admin/cloud-homes/runtime', { signal });
}

export type CloudRuntimePreparation = { desktopVersion: string } & (
  { status: 'pending' | 'preparing' | 'ready' } | { status: 'failed'; error: string }
);

/** 查询各已发布版本的云端验收状态。 */
export function listCloudRuntimeCandidates(signal?: AbortSignal) {
  return api<{ preparations: CloudRuntimePreparation[] }>(
    '/api/admin/cloud-homes/runtime/candidates',
    { signal },
  );
}

export function retryCloudRuntimePreparation(version: string) {
  return api<{ ok: true }>(
    '/api/admin/cloud-homes/runtime/' + encodeURIComponent(version) + '/retry',
    {
      method: 'POST',
    },
  );
}

/** 将已发布桌面版本批准为云 home 空闲后切换的运行时 */
export function approveCloudRuntime(desktopVersion: string) {
  return api<ApprovedRuntimeView>('/api/admin/cloud-homes/runtime/approve', {
    method: 'POST',
    body: { desktopVersion },
  });
}

/** 为账号开通或重新拉起云 home */
export function provisionCloudHome(username: string) {
  return api<CloudHomeProvisionResult>(
    `/api/admin/cloud-homes/${encodeURIComponent(username)}/provision`,
    { method: 'POST' },
  );
}

/** 停用云 home 进程 */
export function stopCloudHome(username: string) {
  return api<CloudHomeView>(`/api/admin/cloud-homes/${encodeURIComponent(username)}/stop`, {
    method: 'POST',
  });
}

/** 在已停或拉起失败后重新拉起云 home */
export function startCloudHome(username: string) {
  return api<CloudHomeView>(`/api/admin/cloud-homes/${encodeURIComponent(username)}/start`, {
    method: 'POST',
  });
}

/** 按当前权益清单重新物化云 home */
export function materializeCloudHome(username: string) {
  return api<CloudHomeView>(`/api/admin/cloud-homes/${encodeURIComponent(username)}/materialize`, {
    method: 'POST',
  });
}

/** 读取某账号云 home 官方入口与同站桥页（仅运行中可用） */
export function getAdminCloudHomeEntry(username: string, signal?: AbortSignal) {
  return api<CloudHomeAdminEntry>(`/api/admin/cloud-homes/${encodeURIComponent(username)}/entry`, {
    signal,
  });
}

/** 在云 home 上安装或卸下市场插件 */
export function cloudHomePluginAction(
  username: string,
  body: { operation: 'install' | 'remove'; entryName: string },
) {
  return api<CloudHomeView>(
    `/api/admin/cloud-homes/${encodeURIComponent(username)}/plugin-action`,
    { method: 'POST', body },
  );
}

/** 读取该 home 已装市场插件（仅包名与版本） */
export function listCloudHomePlugins(username: string, signal?: AbortSignal) {
  return api<CloudHomeInstalledPluginsView>(
    `/api/admin/cloud-homes/${encodeURIComponent(username)}/plugins`,
    { signal },
  );
}
