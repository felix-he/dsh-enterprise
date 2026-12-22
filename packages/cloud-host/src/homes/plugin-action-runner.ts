/**
 * @file 云 home 市场插件装卸执行
 * @desc 容器内官方 dsh plugin。安装包从控制面取来后写进本机 home；出站策略不随安装窗口变更。
 * @author felix-he
 */
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { ContainerEngine } from '../container/engine.js';
import { CLOUD_HOME_CONTAINER_PATH } from '../container/docker-spec.js';
import type { PublishedCliTarFetcher } from '../plugin/fetch-cli-tar.js';
import { readWebPluginVersion } from '../plugin/read-web-plugin-version.js';
import { takeCloudPluginRequest, type CloudPluginOperation } from '../plugin/request-file.js';
import { stagedPluginTarHostPath } from '../plugin/staged-tar.js';
import type { CloudHomeRecord } from './types.js';
import type { RegistryStore } from './registry-store.js';

const PATH_PREFIX =
  'export HOME="/root"; export PATH="/opt/dsh-runtime/node_modules/.bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"; ';

/** 家目录属主。Windows 上 uid 为 0，继续用镜像用户。 */
function homeRunUser(homeHostPath: string): string | undefined {
  try {
    const st = statSync(homeHostPath);
    if (st.uid === 0) return undefined;
    return `${st.uid}:${st.gid}`;
  } catch {
    return undefined;
  }
}

export class PluginActionError extends Error {
  /** 携带可被 HTTP 映射的错误码 */
  constructor(readonly code: string) {
    super(code);
  }
}

export interface PluginActionDirect {
  mode: 'direct';
  operation: CloudPluginOperation;
  /** 目录条目名（npm 包名） */
  entryName: string;
  packageName: string;
}

export interface PluginActionNonce {
  mode: 'nonce';
  nonce: string;
}

export type PluginActionRequest = PluginActionDirect | PluginActionNonce;

export interface PluginActionResult {
  /** 安装或卸下后是否需要只重启该 home（在跑且未停用时） */
  needsRestart: boolean;
}

export interface PluginActionRunnerDeps {
  store: RegistryStore;
  engine: ContainerEngine;
  runtimeDir: string;
  /** 从控制面取已发布插件的 CLI tar。未发布时返回 null。 */
  fetchPublishedCliTar: PublishedCliTarFetcher;
}

/** 将宿主侧 tar 路径映射为容器内可访问路径 */
function hostTarToContainer(tarHostPath: string, homeHostPath: string): string {
  const rel = tarHostPath.slice(homeHostPath.length).replace(/\\/g, '/').replace(/^\//, '');
  return rel.length > 0 ? `${CLOUD_HOME_CONTAINER_PATH}/${rel}` : CLOUD_HOME_CONTAINER_PATH;
}

/**
 * 拼装容器内 dsh plugin 装或卸命令。
 * 命令以 root 执行，才能用到镜像里已经准备好的 pnpm。
 * 结束后把家目录交回属主，避免凭据和 package.json 变成 root 独占。
 */
function buildPluginCliCommand(
  operation: CloudPluginOperation,
  packageOrTar: string,
  runUser: string | undefined,
): string {
  const quoted = packageOrTar.replace(/'/g, "'\\''");
  const cli =
    operation === 'install'
      ? `dsh plugin --profile web add '${quoted}'`
      : `dsh plugin --profile web remove '${quoted}'`;
  if (!runUser) return `${PATH_PREFIX}${cli}`;
  return `${PATH_PREFIX}{ ${cli}; status=$?; chown -R ${runUser} ${CLOUD_HOME_CONTAINER_PATH} || exit 1; exit $status; }`;
}

export class PluginActionRunner {
  /** 注入容器引擎、登记库与出站协调器 */
  constructor(private readonly deps: PluginActionRunnerDeps) {}

  /** 对所有 home 卸下指定包名与版本，返回需重启的用户名 */
  async sweepRemoveMatchingVersion(packageName: string, version: string): Promise<string[]> {
    const needRestart: string[] = [];
    for (const row of this.deps.store.loadAll()) {
      const installed = readWebPluginVersion(row.homeHostPath, packageName);
      if (installed !== version) continue;
      try {
        const outcome = await this.runForRecord(row, {
          mode: 'direct',
          operation: 'remove',
          entryName: packageName,
          packageName,
        });
        if (outcome.needsRestart) needRestart.push(row.username);
      } catch (err) {
        if (err instanceof PluginActionError && err.code === 'container_not_running') continue;
        throw err;
      }
    }
    return needRestart;
  }

  /** 按 direct 或 nonce 请求在容器内执行插件装卸 */
  async run(username: string, request: PluginActionRequest): Promise<PluginActionResult> {
    const record = this.deps.store.get(username);
    if (!record) throw new PluginActionError('not_provisioned');

    let direct: PluginActionDirect;
    if (request.mode === 'nonce') {
      const taken = takeCloudPluginRequest(record.homeHostPath, request.nonce);
      if (!taken) throw new PluginActionError('nonce_mismatch');
      direct = {
        mode: 'direct',
        operation: taken.operation,
        entryName: taken.entryName,
        packageName: taken.entryName,
      };
    } else {
      direct = request;
    }

    return this.runForRecord(record, direct);
  }

  /** 在指定登记记录上执行 direct 模式插件 CLI */
  private async runForRecord(
    record: CloudHomeRecord,
    direct: PluginActionDirect,
  ): Promise<PluginActionResult> {
    const wasRunning =
      Boolean(record.containerId) && (await this.deps.engine.isRunning(record.containerId!));
    if (!wasRunning || !record.containerId) {
      throw new PluginActionError('container_not_running');
    }

    const containerId = record.containerId;

    if (direct.operation === 'install') {
      const tarHost = stagedPluginTarHostPath(record.homeHostPath, direct.entryName);
      if (!tarHost) throw new PluginActionError('tar_missing');
      let tar: Buffer | null;
      try {
        tar = await this.deps.fetchPublishedCliTar(direct.entryName);
      } catch {
        throw new PluginActionError('tar_unavailable');
      }
      if (tar === null) throw new PluginActionError('not_published');
      if (tar.length === 0) throw new PluginActionError('tar_unavailable');
      mkdirSync(dirname(tarHost), { recursive: true });
      writeFileSync(tarHost, tar);
      const tarContainer = hostTarToContainer(tarHost, record.homeHostPath);
      const exec = await this.deps.engine.exec(
        containerId,
        buildPluginCliCommand('install', tarContainer, homeRunUser(record.homeHostPath)),
      );
      if (exec.code !== 0) throw new PluginActionError('cli_failed');
    } else {
      const exec = await this.deps.engine.exec(
        containerId,
        buildPluginCliCommand('remove', direct.packageName, homeRunUser(record.homeHostPath)),
      );
      if (exec.code !== 0) throw new PluginActionError('cli_failed');
    }

    return { needsRestart: wasRunning && !record.deactivated };
  }
}
