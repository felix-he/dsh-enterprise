/**
 * @file 云 home 监督进程入口
 * @desc 独立进程：HTTP 命令面 + 轮询意外退出；不嵌入控制面 HTTP 进程。云 home 目录只在本进程这台机器上。
 * @author felix-he
 */
import './env.js';
import { spawn } from 'node:child_process';
import { ApprovedRuntimeStore } from './runtime/approved-runtime-store.js';
import { loadCloudHostConfig } from './config.js';
import { createDefaultDshVersionRunner } from './runtime/dsh-version.js';
import { RuntimeInstallService } from './runtime/runtime-install.js';
import { RuntimePreparationService, type PublishedCloudReleases } from './runtime/preparation.js';
import { createRuntimeWebProbe } from './runtime/web-probe.js';
import type { CloudHomeMaterializePayload } from '@dsh-enterprise/shared';
import { createDockerCliEngine } from './container/engine.js';
import { listenSupervisorApp } from './http/api-server.js';
import { RegistryStore } from './homes/registry-store.js';
import {
  createCloudMaterializeDownload,
  createControlPlaneMaterializeSource,
} from './materialize/payload-source.js';
import { CloudHomeSupervisor } from './homes/supervisor.js';
import { createControlPlaneCliTarFetcher } from './plugin/fetch-cli-tar.js';
import { ContainerEgressCoordinator } from './egress/coordinator.js';

/** 装配依赖并启动监督进程 HTTP 与轮询 */
async function main(): Promise<void> {
  const config = loadCloudHostConfig();
  const store = new RegistryStore(config.dataDir);
  const approvedStore = new ApprovedRuntimeStore(config.dataDir);
  const runDocker = (args: string[], stdin?: string) =>
    new Promise<{ stdout: string; stderr: string; code: number }>((resolve) => {
      const child = spawn('docker', args, {
        stdio: [stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      });
      child.stdin?.on('error', () => undefined);
      child.stdin?.end(stdin);
      let stdout = '';
      let stderr = '';
      child.stdout!.on('data', (chunk: Buffer) => {
        stdout += chunk.toString();
      });
      child.stderr!.on('data', (chunk: Buffer) => {
        stderr += chunk.toString();
      });
      child.on('error', () => resolve({ stdout, stderr, code: 1 }));
      child.on('close', (code) => resolve({ stdout, stderr, code: code ?? 1 }));
    });
  const runDshVersion = createDefaultDshVersionRunner({
    dockerImage: config.dockerImage,
    runDocker,
  });
  const runtimeInstall = new RuntimeInstallService({
    runtimeRoot: config.runtimeDir,
    dockerImage: config.dockerImage,
    runDocker,
    runDshVersion,
  });
  const engine = createDockerCliEngine(runDocker);
  const materializeSource = createControlPlaneMaterializeSource({
    controlPlaneUrl: config.controlPlaneUrl,
    token: config.token,
  });
  const materializeDownload = createCloudMaterializeDownload({ token: config.token });
  /** 发布目录与验收载荷均取自控制面内部接口。 */
  async function fetchPreparationInput<T>(path: 'releases' | 'probe'): Promise<T> {
    const base = config.controlPlaneUrl.replace(/[/]+$/, '');
    const response = await fetch(base + '/api/internal/cloud-homes/runtime/' + path, {
      headers: { authorization: 'Bearer ' + config.token },
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error('runtime_preparation_input_unavailable');
    return (await response.json()) as T;
  }
  const runtimePreparation = new RuntimePreparationService({
    dataDir: config.dataDir,
    runtimeRoot: config.runtimeDir,
    dockerImage: config.dockerImage,
    runDocker,
    install: runtimeInstall,
    listReleases: () => fetchPreparationInput<PublishedCloudReleases>('releases'),
    probe: createRuntimeWebProbe({
      dataDir: config.dataDir,
      controlPlaneUrl: config.controlPlaneUrl,
      browserHost: config.browserHost,
      dockerNetwork: config.cloudHomeDockerNetwork,
      engine,
      fetchPayload: () => fetchPreparationInput<CloudHomeMaterializePayload>('probe'),
      download: materializeDownload,
    }),
  });
  const egress = new ContainerEgressCoordinator({
    engine,
    controlPlaneUrl: config.controlPlaneUrl,
    dockerNetwork: config.cloudHomeDockerNetwork,
  });
  const supervisor = new CloudHomeSupervisor({
    store,
    approvedStore,
    engine,
    egress,
    homesDir: config.homesDir,
    runtimeDir: config.runtimeDir,
    runtimePreparation,
    runDshVersion,
    publishHost: config.publishHost,
    browserHost: config.browserHost,
    dockerImage: config.dockerImage,
    basePort: config.basePort,
    materializeSource,
    materializeDownload,
    fetchPublishedCliTar: createControlPlaneCliTarFetcher({
      controlPlaneUrl: config.controlPlaneUrl,
      token: config.token,
    }),
    controlPlaneUrl: config.controlPlaneUrl,
    cloudHomeDockerNetwork: config.cloudHomeDockerNetwork,
    runtimeInstall,
  });
  supervisor.startPolling(config.pollIntervalMs);
  await listenSupervisorApp({
    listenHost: config.listenHost,
    listenPort: config.listenPort,
    token: config.token,
    supervisor,
  });
  const reconcileRuntime = () => {
    void runtimePreparation
      .reconcile()
      .catch(() => console.warn('runtime_preparation_reconcile_failed'));
  };
  reconcileRuntime();
  setInterval(reconcileRuntime, 10_000).unref();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
