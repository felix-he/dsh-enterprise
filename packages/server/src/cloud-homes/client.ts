/**
 * @file 监督进程客户端（控制面侧）
 * @desc 经 CLOUD_HOST_TOKEN 调用监督进程。拨号与桥页同源：CLOUD_HOST_BROWSER_HOST 非空且合法时为该主机:3921，否则 127.0.0.1:3921。
 * @author felix-he
 */
import { createCloudHostClient, type CloudHostClient } from '@dsh-enterprise/cloud-host/client';
import { CLOUD_HOST_SUPERVISOR_PORT } from '@dsh-enterprise/cloud-host/config';
import type { CloudHomeProvisionResult, CloudHomeView } from '@dsh-enterprise/cloud-host/types';

export type { CloudHostClient, CloudHomeView, CloudHomeProvisionResult };

let defaultClient: CloudHostClient | null = null;

/** 与云 home 容器 browserHost 拒绝规则一致：裸主机名，无协议、斜杠、端口或空白 */
const BARE_BROWSER_HOST = /^[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/;

/**
 * 控制面拨号主机。CLOUD_HOST_BROWSER_HOST 非空且不是 0.0.0.0 时用该主机；非法形状抛错，不偷偷回环。
 */
function supervisorDialHost(): string {
  const raw = process.env.CLOUD_HOST_BROWSER_HOST?.trim();
  if (!raw || raw === '0.0.0.0') return '127.0.0.1';
  if (!BARE_BROWSER_HOST.test(raw)) throw new Error('CLOUD_HOST_BROWSER_HOST invalid');
  return raw;
}

/** 控制面拨号地址与 /entry-bridge 基址 */
export function supervisorBaseUrl(): string {
  const host = supervisorDialHost();
  return `http://${host}:${CLOUD_HOST_SUPERVISOR_PORT}`;
}

function envClient(): CloudHostClient {
  const token = process.env.CLOUD_HOST_TOKEN?.trim();
  const baseUrl = supervisorBaseUrl();
  if (!token) throw new Error('missing CLOUD_HOST_TOKEN');
  return createCloudHostClient({ baseUrl, token });
}

/** 取得默认监督进程客户端（懒初始化） */
export function getCloudHostClient(): CloudHostClient {
  if (!defaultClient) defaultClient = envClient();
  return defaultClient;
}

/** 注入客户端（路由测试） */
export function setCloudHostClient(client: CloudHostClient | null): void {
  defaultClient = client;
}
