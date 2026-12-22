/**
 * @file 云 home 访问宿主机上的控制面
 * @desc 未加入编排网络且控制面地址是回环时，容器改拨 host.docker.internal 的同一协议与端口。已加入编排网络时不改写。
 * @author felix-he
 */

/** 容器内指向 Docker 宿主机网关的主机名 */
export const CLOUD_HOME_HOST_GATEWAY_HOST = 'host.docker.internal';

/** docker run --add-host 的取值，由 Docker 填入宿主机网关地址 */
export const CLOUD_HOME_HOST_GATEWAY_ARG = `${CLOUD_HOME_HOST_GATEWAY_HOST}:host-gateway`;

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

/**
 * 容器应使用的控制面 URL。
 * 编排网络非空，或控制面不是回环地址时返回 null，调用方继续用原地址。
 */
export function containerLoopbackServerUrl(
  controlPlaneUrl: string,
  dockerNetwork: string | null | undefined,
): string | null {
  if (dockerNetwork?.trim()) return null;
  const trimmed = controlPlaneUrl.trim();
  if (trimmed === '') return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed.includes('://') ? trimmed : `http://${trimmed}`);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (!LOOPBACK_HOSTS.has(host)) return null;
  const port = parsed.port || (parsed.protocol === 'https:' ? '443' : '80');
  return `${parsed.protocol}//${CLOUD_HOME_HOST_GATEWAY_HOST}:${port}`;
}
