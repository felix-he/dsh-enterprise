/**
 * @file 云运行时 Web 验收
 * @desc 用正式容器启动命令与一次性企业 home 验证 Web 可用性。
 * @author Codex
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  runCloudHomeMaterialize,
  type CloudMaterializeDownload,
  type CloudHomeMaterializePayload,
} from '@dsh-enterprise/shared';
import { buildContainerRunPlan } from '../container/docker-spec.js';
import type { ContainerEngine } from '../container/engine.js';
import { containerLoopbackServerUrl } from '../container/host-gateway.js';
import { readWebLaunchTokenFromLogs } from '../login/read-web-launch-token.js';

interface WebProbeOptions {
  dataDir: string;
  controlPlaneUrl: string;
  browserHost: string | null;
  dockerNetwork: string | null;
  engine: ContainerEngine;
  fetchPayload: () => Promise<CloudHomeMaterializePayload>;
  download: CloudMaterializeDownload;
}

const PROBE_PORT = 3080;
/** 等待容器日志出现官方 web 启动令牌的最长时间（与云 home 拉起等待共用） */
export const WEB_START_TIMEOUT_MS = 120_000;

/** 验证登录兑换与浏览器首页，令牌仅通过容器 stdin 传入。 */
const WEB_HTTP_CHECK = `node -e '
  const { readFileSync } = require("node:fs");
  const { request } = require("node:http");
  const { ip, host, token, port } = JSON.parse(readFileSync(0, "utf8"));
  function get(path, cookie) {
    return new Promise((resolve, reject) => {
      const headers = cookie ? { host, cookie } : { host };
      const req = request({ hostname: ip, port, path, headers, signal: AbortSignal.timeout(3000) }, (res) => {
        res.resume();
        resolve(res);
      });
      req.on("error", reject);
      req.end();
    });
  }
  async function probe() {
    const login = await get("/?token=" + encodeURIComponent(token));
    const cookies = login.headers["set-cookie"];
    if (!cookies?.length || login.statusCode < 200 || login.statusCode >= 400) return false;
    const page = await get("/", cookies.map((cookie) => cookie.split(";")[0]).join("; "));
    return page.statusCode === 200 && page.headers["content-type"]?.includes("text/html");
  }
  probe().then((ok) => process.exit(ok ? 0 : 1), () => process.exit(1));
'`;

/**
 * 创建使用当前云 home 镜像的隔离 Web 探测器。
 * @param options 运行时网络、容器和企业物化依赖
 * @returns 安装目录与实际镜像验收成功时完成的探测器
 */
export function createRuntimeWebProbe(options: WebProbeOptions) {
  return async (runtimeDir: string, imageId: string, artifactSha256: string): Promise<void> => {
    const probeName = 'dsh-runtime-probe-' + randomUUID();
    const homeDir = join(options.dataDir, 'runtime-probes', probeName);
    mkdirSync(homeDir, { recursive: true });
    let containerId: string | undefined;
    try {
      const rewrittenUrl = containerLoopbackServerUrl(
        options.controlPlaneUrl,
        options.dockerNetwork,
      );
      let payload: CloudHomeMaterializePayload;
      try {
        payload = await options.fetchPayload();
      } catch {
        throw new Error('probe_control_plane_unavailable');
      }
      if (!payload.artifact) throw new Error('probe_artifact_missing');
      if (payload.artifact.manifestSha256 !== artifactSha256)
        throw new Error('probe_artifact_changed');
      try {
        const outcome = await runCloudHomeMaterialize(homeDir, payload, options.download, {
          enterpriseConfigServerUrl: rewrittenUrl ?? options.controlPlaneUrl,
        });
        if (!outcome.ok) throw new Error(outcome.reason);
      } catch {
        throw new Error('probe_materialize_failed');
      }
      const plan = buildContainerRunPlan({
        containerName: probeName,
        image: imageId,
        homeHostPath: homeDir,
        dshRuntimeHostPath: runtimeDir,
        publishHost: '127.0.0.1',
        port: PROBE_PORT,
        browserHost: options.browserHost,
        dockerNetwork: options.dockerNetwork,
        hostGateway: rewrittenUrl !== null,
      });
      ({ containerId } = await options.engine.run({ ...plan, publishPort: false, capAdd: [] }));
      const deadline = Date.now() + WEB_START_TIMEOUT_MS;
      while (Date.now() < deadline && (await options.engine.isRunning(containerId))) {
        const launchToken = await readWebLaunchTokenFromLogs(
          (id) => options.engine.readLogs(id),
          containerId,
        );
        if (launchToken) {
          const { stdout } = await options.engine.exec(
            containerId,
            "ip -4 -o addr show scope global | awk '{print $4}' | cut -d/ -f1 | head -n1",
          );
          const ip = stdout.trim().split(/\s+/)[0];
          if (ip) {
            const host = (options.browserHost ?? ip) + ':' + PROBE_PORT;
            const stdin = JSON.stringify({ ip, host, token: launchToken, port: PROBE_PORT });
            if ((await options.engine.exec(containerId, WEB_HTTP_CHECK, { stdin })).code === 0)
              return;
          }
        }
        await delay(500);
      }
      throw new Error('probe_web_failed');
    } finally {
      if (containerId) await options.engine.remove(containerId);
      rmSync(homeDir, { recursive: true, force: true });
    }
  };
}
