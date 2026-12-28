/**
 * @file 云 home 监督循环
 * @desc 开通、拉起、停用、意外退出后重拉起；按用户名串行，同一 home 同时只有一个写进程。
 * @author felix-he
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { ApprovedRuntimeStore } from '../runtime/approved-runtime-store.js';
import { buildContainerRunPlan } from '../container/docker-spec.js';
import { containerLoopbackServerUrl } from '../container/host-gateway.js';
import type { DshVersionRunner } from '../runtime/dsh-version.js';
import type { ContainerEngine } from '../container/engine.js';
import { allocatePort } from './ports.js';
import { RegistryStore } from './registry-store.js';
import { checkRuntimeBeforeStart } from '../runtime/launch-gate.js';
import type { RuntimeInstallPort } from '../runtime/runtime-install.js';
import type { RuntimePreparationPort } from '../runtime/preparation.js';
import { isSafeDesktopVersionSegment, runtimeVersionHostDir } from '../runtime/version-dir.js';
import {
  runCloudHomeMaterialize,
  type CloudHomeMaterializeOptions,
  type CloudHomeMaterializePayload,
  type CloudMaterializeDownload,
} from '@dsh-enterprise/shared';
import type {
  ApprovedRuntimeView,
  CloudHomeProvisionResult,
  CloudHomeRecord,
  CloudHomeInstalledPluginsView,
  CloudHomeView,
  CloudHomeStartFailure,
} from './types.js';
import { listInstalledWebPlugins } from '../plugin/list-installed-web-plugins.js';
import type { IdleProbe } from './idle-probe.js';
import { defaultIdleProbe } from './idle-probe.js';
import type { MaterializeSource } from '../materialize/payload-source.js';
import { UserSerialQueue } from './user-serial.js';
import { assertProvisionableUsername, cloudContainerName } from './username-safety.js';
import { buildCloudHomeEntryUrl } from '../login/build-entry-url.js';
import {
  createEngineWebLaunchTokenReader,
  probeWebLaunchTokenFromLogs,
  readWebLaunchTokenFromLogs,
  type ContainerLogReader,
} from '../login/read-web-launch-token.js';
import { WEB_START_TIMEOUT_MS } from '../runtime/web-probe.js';
import {
  PluginActionRunner,
  PluginActionError,
  type PluginActionRequest,
} from './plugin-action-runner.js';
import type { PublishedCliTarFetcher } from '../plugin/fetch-cli-tar.js';
import { writeCloudHomeIdentity } from './identity.js';
import type { ContainerEgressCoordinator } from '../egress/coordinator.js';

/** 监督循环构造依赖 */
export interface SupervisorDeps {
  store: RegistryStore;
  approvedStore: ApprovedRuntimeStore;
  engine: ContainerEngine;
  homesDir: string;
  runtimeDir: string;
  runtimePreparation: RuntimePreparationPort;
  runDshVersion: DshVersionRunner;
  publishHost: string;
  /** 员工浏览器访问用的内网主机；缺省时 getEntry 失败 */
  browserHost: string | null;
  dockerImage: string;
  basePort: number;
  materializeSource: MaterializeSource;
  materializeDownload: CloudMaterializeDownload;
  idleProbe?: IdleProbe;
  /** 读取容器 stdout/stderr；默认经引擎读 docker logs */
  readContainerLogs?: ContainerLogReader;
  /** 安装市场插件时向控制面取 CLI tar。缺省时安装得到未发布。 */
  fetchPublishedCliTar?: PublishedCliTarFetcher;
  egress: ContainerEgressCoordinator;
  controlPlaneUrl: string;
  /** 非空时云 home 加入该 Docker 网络，config.json 用 controlPlaneUrl；空且控制面为回环时改写 */
  cloudHomeDockerNetwork: string | null;
  /** 按版本在容器内安装 @deepseek-ai/dsh；全局串行 */
  runtimeInstall: RuntimeInstallPort;
  /** 等待官方 web 启动令牌的最长时间；默认与运行时 Web 验收一致 */
  webBootWaitTimeoutMs?: number;
}

/** 新建容器拉起后等待官方 web 启动令牌的结果 */
type ContainerBootWaitOutcome = 'ready' | 'boot_failed' | 'pending' | 'exited_uncertain';

/** 当前时刻 ISO 字符串 */
function nowIso(): string {
  return new Date().toISOString();
}

/** 将内部登记转为治理可读视图；未探测入口就绪时 entryReady 为 false */
function toView(record: CloudHomeRecord, entryReady = false): CloudHomeView {
  return {
    username: record.username,
    port: record.port,
    status: record.status,
    entryReady,
    runningVersion: record.runningVersion,
    provisionedAt: record.provisionedAt,
    updatedAt: record.updatedAt,
    startFailure: record.startFailure ?? null,
  };
}

export class CloudHomeSupervisor {
  private readonly runtimeSerial = new UserSerialQueue();
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private readonly userSerial = new UserSerialQueue();
  private readonly idleProbe: IdleProbe;
  private readonly readContainerLogs: ContainerLogReader;
  private readonly pluginRunner: PluginActionRunner;

  /** 组装监督循环依赖并初始化插件执行器 */
  constructor(private readonly deps: SupervisorDeps) {
    this.idleProbe = deps.idleProbe ?? defaultIdleProbe;
    this.readContainerLogs =
      deps.readContainerLogs ?? createEngineWebLaunchTokenReader(deps.engine);
    this.pluginRunner = new PluginActionRunner({
      store: deps.store,
      engine: deps.engine,
      runtimeDir: deps.runtimeDir,
      fetchPublishedCliTar: deps.fetchPublishedCliTar ?? (async () => null),
    });
  }

  /**
   * 物化写盘选项。编排网络上写入控制面原地址。
   * 未入网且控制面是回环地址时，写入容器可达的 host.docker.internal。
   */
  private materializeOptions(): CloudHomeMaterializeOptions | undefined {
    if (this.deps.cloudHomeDockerNetwork) {
      return { enterpriseConfigServerUrl: this.deps.controlPlaneUrl };
    }
    const rewritten = containerLoopbackServerUrl(
      this.deps.controlPlaneUrl,
      this.deps.cloudHomeDockerNetwork,
    );
    if (!rewritten) return undefined;
    return { enterpriseConfigServerUrl: rewritten };
  }

  /**
   * 当前登录账号对应 home 的浏览器入口；未开通、未拉起或读不到官方令牌时返回 null。
   */
  async getEntry(username: string): Promise<{ url: string } | null> {
    const record = this.deps.store.get(username);
    if (!record || !record.containerId) return null;
    if (!this.deps.browserHost) return null;
    const running = await this.deps.engine.isRunning(record.containerId);
    if (!running) return null;
    const token = await readWebLaunchTokenFromLogs(this.readContainerLogs, record.containerId);
    if (!token) return null;
    try {
      const url = buildCloudHomeEntryUrl(this.deps.browserHost, record.port, token);
      return { url };
    } catch {
      return null;
    }
  }

  /** 返回全部 home 的治理视图 */
  async list(): Promise<CloudHomeView[]> {
    const records = this.deps.store.loadAll();
    return Promise.all(records.map((record) => this.viewFor(record)));
  }

  /** 读取单个 home 的治理视图 */
  async get(username: string): Promise<CloudHomeView | null> {
    const row = this.deps.store.get(username);
    return row ? await this.viewFor(row) : null;
  }

  /** 按登记状态与容器日志判断 Web 入口是否可交接 */
  private async resolveEntryReady(record: CloudHomeRecord): Promise<boolean> {
    if (record.status !== 'running') return false;
    if (!record.containerId) return false;
    const running = await this.deps.engine.isRunning(record.containerId);
    if (!running) return false;
    try {
      const token = await readWebLaunchTokenFromLogs(this.readContainerLogs, record.containerId);
      return token !== null;
    } catch {
      return false;
    }
  }

  /** 附带 entryReady 的治理视图 */
  private async viewFor(record: CloudHomeRecord): Promise<CloudHomeView> {
    return { ...toView(record), entryReady: await this.resolveEntryReady(record) };
  }

  /**
   * 读取该 home 磁盘上已装的 web 市场插件；未开通时返回 null。
   */
  listInstalledPlugins(username: string): CloudHomeInstalledPluginsView | null {
    const row = this.deps.store.get(username);
    if (!row) return null;
    return listInstalledWebPlugins(row.homeHostPath);
  }

  /** 读取当前已批准桌面运行时版本 */
  getApprovedRuntime(): ApprovedRuntimeView {
    const row = this.deps.approvedStore.load();
    return { desktopVersion: row?.desktopVersion ?? null };
  }

  /** 返回已发布版本在指定装配包下的验收状态。 */
  getRuntimePreparations(versions: string[], artifactSha256: string | null) {
    return versions.filter(isSafeDesktopVersionSegment).map((desktopVersion) => ({
      desktopVersion,
      ...this.deps.runtimePreparation.status(desktopVersion, artifactSha256),
    }));
  }

  /** 清除失败记录，使后台准备循环再次领取该版本。 */
  retryRuntimePreparation(version: string): void {
    if (!isSafeDesktopVersionSegment(version)) throw new Error('invalid_version');
    this.deps.runtimePreparation.retry(version);
  }

  /** 保存通过验收的目标，实例按各自空闲时间升级。 */
  async approveRuntime(
    desktopVersion: string,
    artifactSha256: string | null,
  ): Promise<ApprovedRuntimeView> {
    const version = desktopVersion.trim();
    if (!isSafeDesktopVersionSegment(version)) throw new Error('invalid_version');
    return this.runtimeSerial.run('runtime', async () => {
      const previous = this.deps.approvedStore.load();
      const verified = await this.deps.runtimePreparation.verified(version, artifactSha256);
      if (!verified) throw new Error('runtime_not_ready');
      if (previous?.desktopVersion === version) {
        if (!previous.verified) this.deps.approvedStore.save({ desktopVersion: version, verified });
        return { desktopVersion: version };
      }
      this.deps.approvedStore.save({ desktopVersion: version, verified });
      await this.scheduleRuntimeUpgradeForRunningHomes();
      return { desktopVersion: version };
    });
  }

  /** 版本变更后：记待空闲升级、重算出口，空闲的 home 立刻停再起 */
  private async scheduleRuntimeUpgradeForRunningHomes(): Promise<void> {
    for (const row of this.deps.store.loadAll()) {
      if (row.deactivated || !row.containerId) continue;
      const running = await this.deps.engine.isRunning(row.containerId);
      if (!running) continue;
      row.pendingRuntimeUpgrade = true;
      row.updatedAt = nowIso();
      this.deps.store.upsert(row);
    }
    await this.reapplyEgressAllRunning();
    for (const row of this.deps.store.loadAll()) {
      if (row.deactivated || !row.pendingRuntimeUpgrade || !row.containerId) continue;
      const running = await this.deps.engine.isRunning(row.containerId);
      if (!running) continue;
      await this.userSerial.run(row.username, async () => {
        const current = this.deps.store.get(row.username);
        if (!current?.pendingRuntimeUpgrade || !current.containerId) return;
        const stillRunning = await this.deps.engine.isRunning(current.containerId);
        if (!stillRunning) return;
        if (await this.idleProbe.hasActiveAgentTurn(current.homeHostPath)) return;
        await this.stopContainerOnly(current);
        await this.startUnlocked(row.username, false, false);
      });
    }
  }

  /** 对所有在跑 home 重新下发出站策略 */
  private async reapplyEgressAllRunning(): Promise<void> {
    let failed = false;
    for (const row of this.deps.store.loadAll()) {
      if (!row.containerId || row.deactivated) continue;
      try {
        await this.deps.egress.applyForRecord(row);
      } catch {
        failed = true;
      }
    }
    if (failed) throw new Error('egress_reapply_failed');
  }

  /** 为账号开通 home 或按契约重新拉起 */
  async provision(username: string): Promise<CloudHomeProvisionResult> {
    return this.userSerial.run(username, () => this.provisionUnlocked(username));
  }

  /** 拉起或重启指定 home 容器 */
  async start(username: string): Promise<CloudHomeView> {
    return this.userSerial.run(username, () => this.startUnlocked(username, true, false));
  }

  /** 停用 home 并标记不再自动拉起 */
  async stop(username: string): Promise<CloudHomeView> {
    return this.userSerial.run(username, () => this.stopUnlocked(username));
  }

  /**
   * 控制面已组装的物化载荷落盘；进程在跑且非空闲时仅记待重启
   */
  async materialize(
    username: string,
    payload: CloudHomeMaterializePayload,
  ): Promise<CloudHomeView> {
    return this.userSerial.run(username, () => this.materializeUnlocked(username, payload));
  }

  /**
   * 市场插件装进或卸出该 home 的 web profile；结束后按需在跑 home 上只停再起。
   */
  async pluginAction(username: string, request: PluginActionRequest): Promise<CloudHomeView> {
    return this.userSerial.run(username, () => this.pluginActionUnlocked(username, request));
  }

  /** 下架后对所有云 home 对照已装版本并卸下匹配的条目 */
  async sweepUnpublishedPlugin(packageName: string, version: string): Promise<void> {
    const restarts = await this.pluginRunner.sweepRemoveMatchingVersion(packageName, version);
    for (const username of restarts) {
      await this.userSerial.run(username, async () => {
        const row = this.deps.store.get(username);
        if (!row || row.deactivated) return;
        await this.stopContainerOnly(row);
        await this.startUnlocked(username, false, false);
      });
    }
  }

  /**
   * 由引擎回调或轮询触发。
   * 日志里已有官方启动令牌，视为运行中意外退出，再拉起。
   * 启动阶段就退出则记 boot_failed，不再自动重建；之后仍可由 start 再拉起。
   */
  async handleUnexpectedExit(username: string): Promise<void> {
    const record = this.deps.store.get(username);
    if (!record || record.deactivated) return;
    await this.userSerial.run(username, async () => {
      const current = this.deps.store.get(username);
      if (!current || current.deactivated) return;
      if (current.containerId) {
        const runningState = await this.deps.engine.probeRunning(current.containerId);
        if (runningState === 'running') return;
        if (runningState === 'unavailable') return;
        const probe = await probeWebLaunchTokenFromLogs(
          this.readContainerLogs,
          current.containerId,
        );
        if (probe.status === 'absent') {
          await this.deps.engine.remove(current.containerId).catch(() => undefined);
          current.containerId = null;
          this.markStartFailed(current, 'boot_failed');
          return;
        }
      }
      await this.startUnlocked(username, false, false);
    });
  }

  /** 启动定时轮询意外退出与待升级处理 */
  startPolling(intervalMs: number): void {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => {
      void this.pollOnce();
    }, intervalMs);
  }

  /** 停止定时轮询 */
  stopPolling(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
  }

  /** 执行一轮意外退出检测（供单测与同步调用） */
  async watchOnce(): Promise<void> {
    await this.pollOnce();
  }

  /** 无锁开通：创建目录登记或直接重新拉起 */
  private async provisionUnlocked(username: string): Promise<CloudHomeProvisionResult> {
    assertProvisionableUsername(username);
    const existing = this.deps.store.get(username);
    if (existing) {
      writeCloudHomeIdentity(existing.homeHostPath, username);
      return this.startUnlocked(username, true, false);
    }
    const all = this.deps.store.loadAll();
    const port = allocatePort(all, this.deps.basePort);
    const homeHostPath = join(this.deps.homesDir, username);
    mkdirSync(homeHostPath, { recursive: true });
    writeCloudHomeIdentity(homeHostPath, username);
    const ts = nowIso();
    const record: CloudHomeRecord = {
      username,
      port,
      homeHostPath,
      containerId: null,
      status: 'stopped',
      deactivated: false,
      runningVersion: null,
      provisionedAt: ts,
      updatedAt: ts,
    };
    this.deps.store.upsert(record);
    return this.startUnlocked(username, true, false);
  }

  /** 无锁拉起：过门闩、物化、跑容器并下发出口 */
  private async startUnlocked(
    username: string,
    reactivate: boolean,
    bootRecoveryPass: boolean,
  ): Promise<CloudHomeView> {
    let record = this.deps.store.get(username);
    if (!record) throw new Error('not provisioned');
    if (reactivate) record.deactivated = false;
    else if (record.deactivated) return await this.viewFor(record);
    if (record.containerId) {
      const runningState = await this.deps.engine.probeRunning(record.containerId);
      if (runningState === 'unavailable') {
        return await this.viewFor(record);
      }
      if (runningState === 'running') {
        const approved = this.deps.approvedStore.load()?.desktopVersion ?? null;
        if (approved !== null && record.runningVersion === approved) {
          record.status = 'running';
          record.startFailure = null;
          record.updatedAt = nowIso();
          this.deps.store.upsert(record);
          return await this.viewFor(record);
        }
        if (approved !== null && record.runningVersion !== approved) {
          if (await this.idleProbe.hasActiveAgentTurn(record.homeHostPath)) {
            record.pendingRuntimeUpgrade = true;
            record.status = 'running';
            record.updatedAt = nowIso();
            this.deps.store.upsert(record);
            return await this.viewFor(record);
          }
          await this.stopContainerOnly(record);
          record = this.deps.store.get(username);
          if (!record) throw new Error('not provisioned');
        } else {
          record.status = 'running';
          record.updatedAt = nowIso();
          this.deps.store.upsert(record);
          return await this.viewFor(record);
        }
      }
    }
    const approved = this.deps.approvedStore.load();
    if (!approved) return this.markStartFailed(record, 'no_approval');
    const runtimeHostPath = runtimeVersionHostDir(this.deps.runtimeDir, approved.desktopVersion);
    const image = approved.verified?.imageId ?? this.deps.dockerImage;
    if (!(await this.deps.runtimeInstall.dockerImagePresent(image))) {
      return this.markStartFailed(record, 'image_missing');
    }
    if (!runtimeHostPath) {
      return this.markStartFailed(record, 'no_approval');
    }
    const gate = await checkRuntimeBeforeStart({
      runtimeDir: runtimeHostPath,
      approved,
      runDshVersion: this.deps.runDshVersion,
    });
    if (!gate.ok) {
      return this.markStartFailed(record, gate.reason);
    }
    const materialize = await this.runMaterializeForStart(username, record);
    if (!materialize.ok) {
      return this.markStartFailed(record, 'materialize_failed');
    }
    if (record.containerId) {
      await this.deps.engine.remove(record.containerId).catch(() => undefined);
      record.containerId = null;
    }
    const plan = buildContainerRunPlan({
      containerName: cloudContainerName(username),
      image,
      homeHostPath: record.homeHostPath,
      dshRuntimeHostPath: runtimeHostPath,
      publishHost: this.deps.publishHost,
      port: record.port,
      browserHost: this.deps.browserHost,
      dockerNetwork: this.deps.cloudHomeDockerNetwork,
      hostGateway:
        containerLoopbackServerUrl(this.deps.controlPlaneUrl, this.deps.cloudHomeDockerNetwork) !=
        null,
    });
    try {
      const { containerId } = await this.deps.engine.run(plan);
      record.containerId = containerId;
      record.status = 'running';
      record.runningVersion = gate.approved.desktopVersion;
      record.pendingRuntimeUpgrade = false;
      record.startFailure = null;
      record.updatedAt = nowIso();
      this.deps.store.upsert(record);
      try {
        await this.deps.egress.applyForRecord(record);
      } catch {
        await this.rollbackContainerAfterEgressFailure(record);
        return toView(record);
      }
    } catch {
      record.containerId = null;
      return this.markStartFailed(record, 'run_failed');
    }
    const boot = await this.waitForContainerBoot(record);
    if (boot === 'boot_failed') {
      if (record.containerId) {
        await this.deps.engine.remove(record.containerId).catch(() => undefined);
        record.containerId = null;
      }
      return this.markStartFailed(record, 'boot_failed');
    }
    if (boot === 'exited_uncertain') {
      if (!bootRecoveryPass) {
        if (record.containerId) {
          await this.deps.engine.remove(record.containerId).catch(() => undefined);
          record.containerId = null;
        }
        return this.startUnlocked(username, reactivate, true);
      }
      record.status = 'stopped';
      record.runningVersion = null;
      record.updatedAt = nowIso();
      this.deps.store.upsert(record);
      return toView(record);
    }
    return await this.viewFor(record);
  }

  /**
   * docker run 成功后阻塞到令牌出现、容器在令牌前退出，或超时。
   * 超时且容器仍在跑时不记 boot_failed，由轮询与 UI「启动中」承接。
   */
  private async waitForContainerBoot(record: CloudHomeRecord): Promise<ContainerBootWaitOutcome> {
    const containerId = record.containerId;
    if (!containerId) return 'pending';
    const timeoutMs = this.deps.webBootWaitTimeoutMs ?? WEB_START_TIMEOUT_MS;
    const deadline = Date.now() + timeoutMs;
    const classify = async (): Promise<ContainerBootWaitOutcome | null> => {
      const runningState = await this.deps.engine.probeRunning(containerId);
      const probe = await probeWebLaunchTokenFromLogs(this.readContainerLogs, containerId);
      if (probe.status === 'token') return 'ready';
      if (runningState === 'unavailable') return null;
      if (runningState === 'stopped') {
        if (probe.status === 'absent') return 'boot_failed';
        return 'exited_uncertain';
      }
      return null;
    };
    while (Date.now() < deadline) {
      const outcome = await classify();
      if (outcome) return outcome;
      await delay(500);
    }
    const finalOutcome = await classify();
    if (finalOutcome === 'ready' || finalOutcome === 'boot_failed') return finalOutcome;
    if (finalOutcome === 'exited_uncertain') return 'exited_uncertain';
    return 'pending';
  }

  /** 记 start-failed 与稳定原因码并返回治理视图 */
  private markStartFailed(record: CloudHomeRecord, failure: CloudHomeStartFailure): CloudHomeView {
    record.status = 'start-failed';
    record.runningVersion = null;
    record.startFailure = failure;
    record.updatedAt = nowIso();
    this.deps.store.upsert(record);
    return toView(record);
  }

  /** 出口策略下发失败：拆掉容器，避免无限制出站继续跑 */
  private async rollbackContainerAfterEgressFailure(record: CloudHomeRecord): Promise<void> {
    if (record.containerId) {
      await this.deps.engine.stop(record.containerId).catch(() => undefined);
      await this.deps.engine.remove(record.containerId).catch(() => undefined);
    }
    record.containerId = null;
    record.status = 'start-failed';
    record.runningVersion = null;
    record.startFailure = 'egress_failed';
    record.updatedAt = nowIso();
    this.deps.store.upsert(record);
  }

  /** 仅停止写进程，不改变 deactivated（物化后重启用） */
  private async stopContainerOnly(record: CloudHomeRecord): Promise<void> {
    if (record.containerId) {
      await this.deps.engine.stop(record.containerId).catch(() => undefined);
      await this.deps.engine.remove(record.containerId).catch(() => undefined);
      record.containerId = null;
      record.status = 'stopped';
      record.runningVersion = null;
      record.updatedAt = nowIso();
      this.deps.store.upsert(record);
    }
  }

  /** 无锁停用：标记 deactivated 并拆掉容器 */
  private async stopUnlocked(username: string): Promise<CloudHomeView> {
    const record = this.deps.store.get(username);
    if (!record) throw new Error('not provisioned');
    record.deactivated = true;
    if (record.containerId) {
      await this.deps.engine.stop(record.containerId).catch(() => undefined);
      await this.deps.engine.remove(record.containerId).catch(() => undefined);
      record.containerId = null;
    }
    record.status = 'stopped';
    record.runningVersion = null;
    record.updatedAt = nowIso();
    this.deps.store.upsert(record);
    return await this.viewFor(record);
  }

  /** 轮询待重启、状态纠偏与意外退出重拉起 */
  private async pollOnce(): Promise<void> {
    for (const record of this.deps.store.loadAll()) {
      if (
        (record.pendingMaterializeRestart || record.pendingRuntimeUpgrade) &&
        record.containerId
      ) {
        const pendingState = await this.deps.engine.probeRunning(record.containerId);
        if (
          pendingState === 'running' &&
          !(await this.idleProbe.hasActiveAgentTurn(record.homeHostPath))
        ) {
          record.pendingMaterializeRestart = false;
          record.pendingRuntimeUpgrade = false;
          record.updatedAt = nowIso();
          this.deps.store.upsert(record);
          await this.userSerial.run(record.username, async () => {
            const row = this.deps.store.get(record.username);
            if (!row) return;
            await this.stopContainerOnly(row);
            await this.startUnlocked(record.username, false, false);
          });
          continue;
        }
      }
      if (record.deactivated || !record.containerId) continue;
      const runningState = await this.deps.engine.probeRunning(record.containerId);
      if (runningState === 'unavailable') continue;
      if (runningState === 'running') {
        if (record.status !== 'running') {
          record.status = 'running';
          record.updatedAt = nowIso();
          this.deps.store.upsert(record);
        }
        continue;
      }
      if (record.status === 'start-failed') continue;
      await this.handleUnexpectedExit(record.username);
    }
  }

  /** 拉起前从控制面拉取并执行物化 */
  private async runMaterializeForStart(
    username: string,
    record: CloudHomeRecord,
  ): Promise<{ ok: boolean }> {
    const payload = await this.deps.materializeSource.fetch(username);
    const outcome = await runCloudHomeMaterialize(
      record.homeHostPath,
      payload,
      this.deps.materializeDownload,
      this.materializeOptions(),
    );
    return { ok: outcome.ok };
  }

  /** 无锁执行插件装卸并在需要时重启 home */
  private async pluginActionUnlocked(
    username: string,
    request: PluginActionRequest,
  ): Promise<CloudHomeView> {
    const outcome = await this.pluginRunner.run(username, request);
    if (outcome.needsRestart) {
      const record = this.deps.store.get(username);
      if (record && !record.deactivated) {
        await this.stopContainerOnly(record);
        return this.startUnlocked(username, false, false);
      }
    }
    const row = this.deps.store.get(username);
    if (!row) throw new PluginActionError('not_provisioned');
    return await this.viewFor(row);
  }

  /** 无锁物化：写盘、重算出口并按空闲决定立刻重启 */
  private async materializeUnlocked(
    username: string,
    payload: CloudHomeMaterializePayload,
  ): Promise<CloudHomeView> {
    const record = this.deps.store.get(username);
    if (!record) throw new Error('not provisioned');
    const outcome = await runCloudHomeMaterialize(
      record.homeHostPath,
      payload,
      this.deps.materializeDownload,
      this.materializeOptions(),
    );
    if (!outcome.ok) {
      throw new Error('materialize_failed');
    }
    await this.deps.egress.applyForRecord(record);
    const running =
      record.containerId != null && (await this.deps.engine.isRunning(record.containerId));
    if (running) {
      if (await this.idleProbe.hasActiveAgentTurn(record.homeHostPath)) {
        record.pendingMaterializeRestart = true;
        record.updatedAt = nowIso();
        this.deps.store.upsert(record);
      } else {
        record.pendingMaterializeRestart = false;
        record.updatedAt = nowIso();
        this.deps.store.upsert(record);
        await this.stopContainerOnly(record);
        return this.startUnlocked(username, false, false);
      }
    }
    record.updatedAt = nowIso();
    this.deps.store.upsert(record);
    return await this.viewFor(record);
  }
}
