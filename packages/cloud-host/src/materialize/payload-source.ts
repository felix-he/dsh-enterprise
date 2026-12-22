/**
 * @file 云 home 物化载荷来源
 * @desc 监督进程经控制面 HTTP 拉取清单、模型配置与凭据；凭据明文不进登记 JSON。
 * @author felix-he
 */
import { createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { CloudHomeMaterializePayload } from '@dsh-enterprise/shared';

export interface MaterializeSource {
  fetch(username: string): Promise<CloudHomeMaterializePayload>;
}

export interface MaterializeSourceOptions {
  controlPlaneUrl: string;
  token: string;
  fetchImpl?: typeof fetch;
}

/**
 * 从控制面内部接口拉取物化载荷（Bearer 与 CLOUD_HOST_TOKEN 一致）
 */
export function createControlPlaneMaterializeSource(
  options: MaterializeSourceOptions,
): MaterializeSource {
  const fetchImpl = options.fetchImpl ?? fetch;
  const base = options.controlPlaneUrl.replace(/\/$/, '');

  return {
    /** 向控制面请求该账号的物化载荷 */
    async fetch(username) {
      const res = await fetchImpl(
        `${base}/api/internal/cloud-homes/${encodeURIComponent(username)}/materialize-payload`,
        {
          headers: { authorization: `Bearer ${options.token}` },
        },
      );
      const body = (await res.json().catch(() => ({}))) as CloudHomeMaterializePayload & {
        error?: string;
      };
      if (!res.ok) {
        throw new Error(body.error || `materialize_payload_${res.status}`);
      }
      return body;
    },
  };
}

export interface MaterializeDownloadOptions {
  token: string;
  fetchImpl?: typeof fetch;
}

/** 下载装配包或专家 bundle（Bearer 与 CLOUD_HOST_TOKEN 一致） */
export function createCloudMaterializeDownload(
  options: MaterializeDownloadOptions,
): (absoluteUrl: string, destPath: string) => Promise<void> {
  const fetchImpl = options.fetchImpl ?? fetch;

  /** 带 Bearer 下载远程文件到宿主路径 */
  return async (absoluteUrl, destPath) => {
    const res = await fetchImpl(absoluteUrl, {
      headers: { authorization: `Bearer ${options.token}` },
    });
    if (!res.ok || !res.body) {
      throw new Error(`download_failed_${res.status}`);
    }
    const nodeStream = Readable.fromWeb(res.body as import('stream/web').ReadableStream);
    await pipeline(nodeStream, createWriteStream(destPath));
  };
}
