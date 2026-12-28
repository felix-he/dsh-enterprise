import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@dsh-enterprise/shared', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@dsh-enterprise/shared')>();
  return {
    ...mod,
    runCloudHomeMaterialize: vi.fn(async () => ({ ok: true as const })),
  };
});

import { ApprovedRuntimeStore } from '../../src/runtime/approved-runtime-store.js';
import { createFakeContainerEngine } from '../../src/container/engine.js';
import type { IdleProbe } from '../../src/homes/idle-probe.js';
import { RegistryStore } from '../../src/homes/registry-store.js';
import { CloudHomeSupervisor } from '../../src/homes/supervisor.js';
import { testEgressCoordinator } from '../egress/fixture.js';
import { writeCloudHostRuntimeDir } from './fixture.js';
import { createMockRuntimeInstall, preparedRuntime, unpreparedRuntime } from './install-mock.js';
import type { RuntimeInstallPort } from '../../src/runtime/runtime-install.js';
import { RuntimeInstallService } from '../../src/runtime/runtime-install.js';
import { DEFAULT_CLOUD_HOME_DOCKER_IMAGE } from '../../src/config.js';

const V1 = '0.2.2-rc.5';
const V2 = '0.2.3-rc.1';

function buildVersionReports(runtimeDir: string): Map<string, string> {
  return new Map([
    [join(runtimeDir, V1), V1],
    [join(runtimeDir, V2), V2],
  ]);
}

function fixture(options?: {
  idleProbe?: IdleProbe;
  failOnRunAttempt?: (containerName: string, attempt: number) => boolean;
  failExecWhen?: (command: string) => boolean;
  ensureThrows?: string;
  imagePresent?: boolean;
  runtimeInstall?: RuntimeInstallPort;
  versionReports?: Map<string, string>;
}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'cloud-upgrade-'));
  const runtimeDir = join(dataDir, 'runtime');
  mkdirSync(runtimeDir, { recursive: true });
  writeCloudHostRuntimeDir(join(runtimeDir, V1));
  const homesDir = join(dataDir, 'homes');
  mkdirSync(homesDir, { recursive: true });
  const approvedStore = new ApprovedRuntimeStore(dataDir);
  approvedStore.save({ desktopVersion: V1 });
  const store = new RegistryStore(dataDir);
  const engine = createFakeContainerEngine({
    failOnRunAttempt: options?.failOnRunAttempt,
    failExecWhen: options?.failExecWhen,
  });
  const egress = testEgressCoordinator(engine);
  const versionReports = options?.versionReports ?? buildVersionReports(runtimeDir);
  const runtimeInstall =
    options?.runtimeInstall ??
    createMockRuntimeInstall({
      runtimeRoot: runtimeDir,
      ensureThrows: options?.ensureThrows,
      imagePresent: options?.imagePresent,
      onEnsure: (version) => {
        versionReports.set(join(runtimeDir, version), version);
      },
    });
  const runtimePreparation =
    options?.ensureThrows || options?.imagePresent === false
      ? unpreparedRuntime
      : preparedRuntime(runtimeDir, (version) => {
          versionReports.set(join(runtimeDir, version), version);
        });
  const runDshVersion = async (dir: string) => versionReports.get(dir) ?? null;
  const supervisor = new CloudHomeSupervisor({
    store,
    approvedStore,
    engine,
    egress,
    homesDir,
    runtimeDir,
    runtimePreparation,
    runDshVersion,
    publishHost: '0.0.0.0',
    browserHost: '10.0.0.5',
    dockerImage: DEFAULT_CLOUD_HOME_DOCKER_IMAGE,
    basePort: 20080,
    materializeSource: {
      fetch: async () => ({
        serverUrl: 'http://127.0.0.1',
        signingPublicKey: '',
        trustedPublicKeys: [],
        artifact: null,
        presets: [],
        modelProfile: { catalogProviders: [], customProviders: [] },
        deepseekApiKey: null,
        account: { username: 'test', displayName: null },
        credentials: {},
      }),
    },
    materializeDownload: async () => undefined,
    idleProbe: options?.idleProbe,
    controlPlaneUrl: 'http://127.0.0.1:3000',
    cloudHomeDockerNetwork: null,
    runtimeInstall,
    webBootWaitTimeoutMs: 5_000,
  });
  return {
    supervisor,
    engine,
    store,
    approvedStore,
    homesDir,
    runtimeDir,
    runtimeInstall,
    versionReports,
  };
}

describe('云 home 官方运行时升级', () => {
  it('未通过运行时验收时不改已批准记录、不停容器', async () => {
    const { supervisor, engine, approvedStore } = fixture({
      ensureThrows: 'install_version_mismatch',
    });
    await supervisor.provision('alice');
    expect(engine.states.size).toBe(1);
    await expect(supervisor.approveRuntime(V2, null)).rejects.toThrow('runtime_not_ready');
    expect(approvedStore.load()?.desktopVersion).toBe(V1);
    expect((await supervisor.get('alice'))?.runningVersion).toBe(V1);
    expect(engine.states.size).toBe(1);
  });

  it('镜像缺失时不改已批准记录且不删其他版本目录', async () => {
    const { supervisor, approvedStore, runtimeDir } = fixture({
      imagePresent: false,
    });
    await supervisor.provision('alice');
    await expect(supervisor.approveRuntime(V2, null)).rejects.toThrow('runtime_not_ready');
    expect(approvedStore.load()?.desktopVersion).toBe(V1);
    expect(existsSync(join(runtimeDir, V1))).toBe(true);
    expect(existsSync(join(runtimeDir, V2))).toBe(false);
  });

  it('版本变更后忙碌 home 保持旧进程，空闲探针后再只重启该 home', async () => {
    const busy: Record<string, boolean> = { alice: true, bob: false };
    const idle: IdleProbe = {
      hasActiveAgentTurn: async (homeHostPath) => {
        const user = homeHostPath.split(/[/\\]/).pop() ?? '';
        return busy[user] ?? false;
      },
    };
    const { supervisor, engine, store } = fixture({ idleProbe: idle });
    await supervisor.provision('alice');
    await supervisor.provision('bob');
    expect(engine.states.size).toBe(2);
    await supervisor.approveRuntime(V2, null);
    expect((await supervisor.get('bob'))?.runningVersion).toBe(V2);
    expect((await supervisor.get('alice'))?.runningVersion).toBe(V1);
    expect(engine.states.size).toBe(2);
    busy.alice = false;
    await supervisor.watchOnce();
    expect((await supervisor.get('alice'))?.runningVersion).toBe(V2);
    expect((await supervisor.get('bob'))?.runningVersion).toBe(V2);
    expect(engine.states.size).toBe(2);
    expect(store.get('alice')?.pendingRuntimeUpgrade).toBeFalsy();
  });

  it('升级重启后会话与凭据文件仍在', async () => {
    const { supervisor, store } = fixture();
    await supervisor.provision('alice');
    const home = store.get('alice')!.homeHostPath;
    const sessionPath = join(home, 'sessions', 'keep-me.log');
    mkdirSync(join(home, 'sessions'), { recursive: true });
    writeFileSync(sessionPath, 'session-body\n');
    const credPath = join(home, '.credentials.yaml');
    writeFileSync(credPath, 'token: secret\n');
    await supervisor.approveRuntime(V2, null);
    expect(existsSync(sessionPath)).toBe(true);
    expect(readFileSync(sessionPath, 'utf8')).toBe('session-body\n');
    expect(existsSync(credPath)).toBe(true);
    expect(readFileSync(credPath, 'utf8')).toBe('token: secret\n');
    expect(existsSync(home)).toBe(true);
  });

  it('门闩不通过时不 run', async () => {
    const { supervisor, engine, store, versionReports, runtimeDir } = fixture();
    await supervisor.provision('alice');
    await supervisor.approveRuntime(V2, null);
    expect((await supervisor.get('alice'))?.status).toBe('running');
    const id = store.get('alice')?.containerId;
    expect(id).toBeTruthy();
    versionReports.set(join(runtimeDir, V2), V1);
    engine.setContainerLogs(id!, 'dsh web: http://172.20.0.2:18080/?token=test-launch-token\n');
    engine.simulateExit(id!);
    await supervisor.handleUnexpectedExit('alice');
    expect((await supervisor.get('alice'))?.status).toBe('start-failed');
    const running = [...engine.states.values()].filter((row) => row.running);
    expect(running).toHaveLength(0);
  });

  it('已停用 home 不参与升级拉起', async () => {
    const { supervisor, engine } = fixture();
    await supervisor.provision('alice');
    await supervisor.stop('alice');
    expect(engine.states.size).toBe(0);
    await supervisor.approveRuntime(V2, null);
    expect((await supervisor.get('alice'))?.status).toBe('stopped');
    expect(engine.states.size).toBe(0);
  });

  it('已在跑且 runningVersion 等于已批准时显式 start 不重启', async () => {
    const { supervisor, engine } = fixture();
    await supervisor.provision('alice');
    const idBefore = [...engine.states.keys()][0];
    await supervisor.start('alice');
    const idAfter = [...engine.states.keys()][0];
    expect(idBefore).toBe(idAfter);
    expect(engine.states.size).toBe(1);
  });

  it('出口重算失败时抛错且不停容器，保留待升级标记', async () => {
    let egressExec = 0;
    const { supervisor, engine, store, approvedStore } = fixture({
      failExecWhen: (cmd) => {
        if (!cmd.includes('DSH Cloud Home Egress')) return false;
        egressExec += 1;
        return egressExec > 1;
      },
    });
    await supervisor.provision('alice');
    const containerId = store.get('alice')?.containerId;
    expect(containerId).toBeTruthy();
    await expect(supervisor.approveRuntime(V2, null)).rejects.toThrow('egress_reapply_failed');
    expect(approvedStore.load()?.desktopVersion).toBe(V2);
    expect((await supervisor.get('alice'))?.runningVersion).toBe(V1);
    expect((await supervisor.get('alice'))?.status).toBe('running');
    expect(await engine.isRunning(containerId!)).toBe(true);
    expect(store.get('alice')?.pendingRuntimeUpgrade).toBe(true);
  });

  it('重复批准当前版本幂等返回且不重启', async () => {
    const { supervisor, engine, approvedStore, runtimeInstall } = fixture();
    await supervisor.provision('alice');
    const sizeBefore = engine.states.size;
    const installSpy = runtimeInstall as RuntimeInstallPort & { installCalls: string[] };
    installSpy.installCalls.length = 0;
    const result = await supervisor.approveRuntime(V1, null);
    expect(installSpy.installCalls).toEqual([]);
    expect(result.desktopVersion).toBe(V1);
    expect(approvedStore.load()?.desktopVersion).toBe(V1);
    expect(engine.states.size).toBe(sizeBefore);
    expect((await supervisor.get('alice'))?.runningVersion).toBe(V1);
  });

  it('已批准与请求相同但版本目录 --version 不对时失败且不改已批准', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'cloud-upgrade-idem-'));
    const runtimeDir = join(dataDir, 'runtime');
    mkdirSync(runtimeDir, { recursive: true });
    writeCloudHostRuntimeDir(join(runtimeDir, V1));
    const approvedStore = new ApprovedRuntimeStore(dataDir);
    approvedStore.save({ desktopVersion: V1 });
    const store = new RegistryStore(dataDir);
    const engine = createFakeContainerEngine();
    const egress = testEgressCoordinator(engine);
    const runtimeInstall = new RuntimeInstallService({
      runtimeRoot: runtimeDir,
      dockerImage: DEFAULT_CLOUD_HOME_DOCKER_IMAGE,
      runDocker: async (args) => {
        if (args[0] === 'image') return { code: 0, stdout: '', stderr: '' };
        return { code: 0, stdout: '', stderr: '' };
      },
      runDshVersion: async () => 'wrong-version',
    });
    const homesDir = join(dataDir, 'homes');
    mkdirSync(homesDir, { recursive: true });
    const supervisor = new CloudHomeSupervisor({
      store,
      approvedStore,
      engine,
      egress,
      homesDir,
      runtimeDir,
      runtimePreparation: unpreparedRuntime,
      runDshVersion: async () => 'wrong-version',
      publishHost: '0.0.0.0',
      browserHost: '10.0.0.5',
      dockerImage: DEFAULT_CLOUD_HOME_DOCKER_IMAGE,
      basePort: 20080,
      materializeSource: {
        fetch: async () => ({
          serverUrl: 'http://127.0.0.1',
          signingPublicKey: '',
          trustedPublicKeys: [],
          artifact: null,
          presets: [],
          modelProfile: { catalogProviders: [], customProviders: [] },
          deepseekApiKey: null,
          account: { username: 'test', displayName: null },
          credentials: {},
        }),
      },
      materializeDownload: async () => undefined,
      controlPlaneUrl: 'http://127.0.0.1:3000',
      cloudHomeDockerNetwork: null,
      runtimeInstall,
      webBootWaitTimeoutMs: 5_000,
    });
    await expect(supervisor.approveRuntime(V1, null)).rejects.toThrow('runtime_not_ready');
    expect(approvedStore.load()?.desktopVersion).toBe(V1);
  });

  it('已批准与请求相同但镜像缺失时失败且不改已批准', async () => {
    const { supervisor, approvedStore, runtimeInstall } = fixture({ imagePresent: false });
    await expect(supervisor.approveRuntime(V2, null)).rejects.toThrow('runtime_not_ready');
    expect(approvedStore.load()?.desktopVersion).toBe(V1);
    expect(
      (runtimeInstall as RuntimeInstallPort & { installCalls: string[] }).installCalls,
    ).toEqual([]);
  });

  it('拉起挂载路径是已批准版本子目录', async () => {
    const { supervisor, engine } = fixture();
    await supervisor.provision('alice');
    const mount = [...engine.states.values()][0]?.plan.mounts.find(
      (m) => m.containerPath === '/opt/dsh-runtime',
    );
    expect(mount?.hostPath.replace(/\\/g, '/')).toMatch(/runtime\/0\.2\.2-rc\.5$/);
  });
});
