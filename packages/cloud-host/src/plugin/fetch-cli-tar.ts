/**
 * @file 从控制面拉取已发布插件的 CLI tar
 * @desc 监督进程安装市场插件时使用。云 home 目录只在监督进程这台机器上。
 * @author felix-he
 */

export type PublishedCliTarFetcher = (entryName: string) => Promise<Buffer | null>;

export interface CliTarFetchOptions {
  controlPlaneUrl: string;
  token: string;
  fetchImpl?: typeof fetch;
}

/**
 * 向控制面取官方 CLI tar。未发布为 null。其它失败抛错，由调用方转成安装失败。
 */
export function createControlPlaneCliTarFetcher(options: CliTarFetchOptions): PublishedCliTarFetcher {
  const fetchImpl = options.fetchImpl ?? fetch;
  const base = options.controlPlaneUrl.replace(/\/$/, '');

  return async (entryName) => {
    const res = await fetchImpl(
      `${base}/api/internal/cloud-homes/plugins/cli-tar?name=${encodeURIComponent(entryName)}`,
      { headers: { authorization: `Bearer ${options.token}` } },
    );
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`cli_tar_${res.status}`);
    }
    return Buffer.from(await res.arrayBuffer());
  };
}
