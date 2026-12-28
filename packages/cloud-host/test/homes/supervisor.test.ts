import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { runCloudHomeMaterialize } from '@dsh-enterprise/shared';

vi.mock('@dsh-enterprise/shared', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@dsh-enterprise/shared')>();
  return {
    ...mod,
    runCloudHomeMaterialize: vi.fn(async () => ({ ok: true as const })),
  };
});
import { ApprovedRuntimeStore } from '../../src/runtime/approved-runtime-store.js';
import { dockerRunArgs } from '../../src/container/docker-spec.js';
import { createFakeContainerEngine } from '../../src/container/engine.js';
import { RegistryStore } from '../../src/homes/registry-store.js';
import { CloudHomeSupervisor } from '../../src/homes/supervisor.js';
import { cloudContainerName } from '../../src/homes/username-safety.js';
import { testEgressCoordinator } from '../egress/fixture.js';
import { writeCloudHostRuntimeDir } from '../runtime/fixture.js';
import { createMockRuntimeInstall, preparedRuntime } from '../runtime/install-mock.js';
import { DEFAULT_CLOUD_HOME_DOCKER_IMAGE } from '../../src/config.js';

const APPROVED_VERSION = '0.2.2-rc.5';
const WEB_READY_LOG = 'dsh web: http://172.20.0.2:18080/?token=test-launch-token\n';

function fixtureSupervisor(options?: {
  failOnRunAttempt?: (containerName: string, attempt: number) => boolean;
  runDelayMs?: number;
  approved?: boolean;
  reportedVersion?: string | null;
  skipRuntimeBin?: boolean;
  cloudHomeDockerNetwork?: string | null;
  controlPlaneUrl?: string;
  skipAutoBootLog?: boolean;
  webBootWaitTimeoutMs?: number;
  onContainerRun?: (
    containerId: string,
    engine: ReturnType<typeof createFakeContainerEngine>,
  ) => void;
  failReadLogsFor?: (containerId: string) => boolean;
  failInspectFor?: (containerId: string) => boolean;
}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'cloud-host-'));
  const homesDir = join(dataDir, 'homes');
  mkdirSync(homesDir, { recursive: true });
  const runtimeDir = join(dataDir, 'runtime');
  mkdirSync(runtimeDir, { recursive: true });
  const versionRuntimeDir = join(runtimeDir, APPROVED_VERSION);
  if (!options?.skipRuntimeBin) {
    writeCloudHostRuntimeDir(versionRuntimeDir);
  }
  const runtimeInstall = createMockRuntimeInstall({ runtimeRoot: runtimeDir });
  const approvedStore = new ApprovedRuntimeStore(dataDir);
  if (options?.approved !== false) {
    approvedStore.save({ desktopVersion: APPROVED_VERSION });
  }
  const reported =
    options?.reportedVersion === undefined ? APPROVED_VERSION : options.reportedVersion;
  const store = new RegistryStore(dataDir);
  const engine = createFakeContainerEngine({
    failOnRunAttempt: options?.failOnRunAttempt,
    runDelayMs: options?.runDelayMs,
    failReadLogsFor: options?.failReadLogsFor,
    failInspectFor: options?.failInspectFor,
    injectDefaultBootLog: options?.skipAutoBootLog ? false : undefined,
    onContainerRun: (containerId) => {
      options?.onContainerRun?.(containerId, engine);
    },
  });
  const egress = testEgressCoordinator(engine);
  const supervisor = new CloudHomeSupervisor({
    store,
    approvedStore,
    engine,
    egress,
    homesDir,
    runtimeDir,
    runtimePreparation: preparedRuntime(runtimeDir),
    runDshVersion: async () => reported,
    runtimeInstall,
    publishHost: '0.0.0.0',
    browserHost: '10.0.0.5',
    dockerImage: DEFAULT_CLOUD_HOME_DOCKER_IMAGE,
    basePort: 18080,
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
    controlPlaneUrl: options?.controlPlaneUrl ?? 'http://server:3000',
    cloudHomeDockerNetwork: options?.cloudHomeDockerNetwork ?? null,
    webBootWaitTimeoutMs: options?.webBootWaitTimeoutMs ?? 5_000,
  });
  return { supervisor, engine, store, dataDir, approvedStore, runtimeDir };
}

describe('CloudHomeSupervisor', () => {
  it('配置云 home Docker 网络时 run plan 带上 dockerNetwork', async () => {
    const { supervisor, engine } = fixtureSupervisor({
      cloudHomeDockerNetwork: 'dsh-enterprise_default',
    });
    await supervisor.provision('alice');
    const plan = [...engine.states.values()][0]?.plan;
    expect(plan?.dockerNetwork).toBe('dsh-enterprise_default');
    expect(plan?.hostGateway).toBe(false);
    expect(dockerRunArgs(plan!).join(' ')).not.toContain('host.docker.internal');
    const options = vi.mocked(runCloudHomeMaterialize).mock.calls.at(-1)?.[3];
    expect(options).toEqual({ enterpriseConfigServerUrl: 'http://server:3000' });
  });

  it('本机回环控制面写给容器 host.docker.internal，并加上 host-gateway', async () => {
    vi.mocked(runCloudHomeMaterialize).mockClear();
    const { supervisor, engine } = fixtureSupervisor({
      controlPlaneUrl: 'http://127.0.0.1:3000',
      cloudHomeDockerNetwork: null,
    });
    await supervisor.provision('alice');
    const plan = [...engine.states.values()][0]?.plan;
    expect(plan?.hostGateway).toBe(true);
    expect(plan?.dockerNetwork).toBeUndefined();
    const args = dockerRunArgs(plan!);
    const addHost = args.indexOf('--add-host');
    const image = args.indexOf(DEFAULT_CLOUD_HOME_DOCKER_IMAGE);
    expect(args[addHost + 1]).toBe('host.docker.internal:host-gateway');
    expect(addHost).toBeGreaterThan(-1);
    expect(addHost).toBeLessThan(image);
    const options = vi.mocked(runCloudHomeMaterialize).mock.calls.at(-1)?.[3];
    expect(options).toEqual({ enterpriseConfigServerUrl: 'http://host.docker.internal:3000' });
  });

  it('两个账号同时开通得到两个容器、两个不同端口、两份 home', async () => {
    const { supervisor, engine } = fixtureSupervisor();
    const a = await supervisor.provision('alice');
    const b = await supervisor.provision('bob');
    expect(a.port).not.toBe(b.port);
    expect(a.status).toBe('running');
    expect(b.status).toBe('running');
    expect(a.runningVersion).toBe(APPROVED_VERSION);
    expect(engine.states.size).toBe(2);
  });

  it('同一 home 显式 start 时若已在跑则不再开第二个写进程', async () => {
    const { supervisor, engine } = fixtureSupervisor();
    await supervisor.provision('alice');
    expect(engine.states.size).toBe(1);
    await supervisor.start('alice');
    expect(engine.states.size).toBe(1);
  });

  it('停用后不会再拉起', async () => {
    const { supervisor, engine } = fixtureSupervisor();
    await supervisor.provision('alice');
    await supervisor.stop('alice');
    await supervisor.handleUnexpectedExit('alice');
    expect((await supervisor.get('alice'))?.status).toBe('stopped');
    expect(engine.states.size).toBe(0);
  });

  it('未停用时意外退出会再拉起', async () => {
    const { supervisor, engine } = fixtureSupervisor();
    await supervisor.provision('alice');
    const id = [...engine.states.keys()][0]!;
    engine.setContainerLogs(id, WEB_READY_LOG);
    engine.simulateExit(id);
    await supervisor.handleUnexpectedExit('alice');
    expect((await supervisor.get('alice'))?.status).toBe('running');
    expect(engine.states.size).toBe(1);
  });

  it('拉起等到日志出现官方令牌后 entryReady 为 true', async () => {
    const { supervisor } = fixtureSupervisor({
      skipAutoBootLog: true,
      onContainerRun: (id, eng) => {
        setTimeout(() => eng.setContainerLogs(id, WEB_READY_LOG), 40);
      },
    });
    const view = await supervisor.provision('alice');
    expect(view.status).toBe('running');
    expect(view.entryReady).toBe(true);
  });

  it('拉起时容器在令牌前退出则 start-failed boot_failed', async () => {
    const { supervisor, engine } = fixtureSupervisor({
      skipAutoBootLog: true,
      onContainerRun: (id, eng) => {
        eng.simulateExit(id);
      },
    });
    const view = await supervisor.provision('alice');
    expect(view.status).toBe('start-failed');
    expect(view.startFailure).toBe('boot_failed');
    expect([...engine.states.values()].filter((row) => row.running)).toHaveLength(0);
  });

  it('启动阶段退出记 boot_failed，轮询不再重建', async () => {
    const { supervisor, engine } = fixtureSupervisor({
      skipAutoBootLog: true,
      webBootWaitTimeoutMs: 80,
    });
    await supervisor.provision('alice');
    const id = [...engine.states.keys()][0]!;
    engine.simulateExit(id);
    await supervisor.handleUnexpectedExit('alice');
    const failed = await supervisor.get('alice');
    expect(failed?.status).toBe('start-failed');
    expect(failed?.startFailure).toBe('boot_failed');
    await supervisor.watchOnce();
    expect((await supervisor.get('alice'))?.status).toBe('start-failed');
    expect([...engine.states.values()].filter((row) => row.running)).toHaveLength(0);
  });

  it('启动等待时 inspect 失败且无令牌不误记 boot_failed', async () => {
    const { supervisor, engine } = fixtureSupervisor({
      skipAutoBootLog: true,
      webBootWaitTimeoutMs: 120,
      failInspectFor: () => true,
    });
    const view = await supervisor.provision('alice');
    expect(view.status).toBe('running');
    expect(view.startFailure).toBeNull();
    expect([...engine.states.values()].filter((row) => row.running)).toHaveLength(1);
  });

  it('保活 inspect 不可用时既不拆容器也不记失败', async () => {
    let inspectUnavailable = false;
    const { supervisor, engine } = fixtureSupervisor({
      failInspectFor: () => inspectUnavailable,
    });
    await supervisor.provision('alice');
    const id = [...engine.states.keys()][0]!;
    inspectUnavailable = true;
    await supervisor.handleUnexpectedExit('alice');
    expect(engine.states.get(id)?.running).toBe(true);
    expect((await supervisor.get('alice'))?.status).toBe('running');
    expect((await supervisor.get('alice'))?.startFailure).toBeNull();
    await supervisor.watchOnce();
    expect(engine.states.get(id)?.running).toBe(true);
    expect((await supervisor.get('alice'))?.status).toBe('running');
  });

  it('轮询 inspect 不可用时跳过且保留在跑容器', async () => {
    const { supervisor, engine } = fixtureSupervisor({
      failInspectFor: () => true,
    });
    await supervisor.provision('alice');
    const id = [...engine.states.keys()][0]!;
    await supervisor.watchOnce();
    expect(engine.states.get(id)?.running).toBe(true);
    expect((await supervisor.get('alice'))?.status).toBe('running');
    expect((await supervisor.get('alice'))?.startFailure).toBeNull();
  });

  it('登记容器已从引擎消失时轮询会再拉起', async () => {
    const { supervisor, engine, store } = fixtureSupervisor();
    await supervisor.provision('alice');
    const id = store.get('alice')!.containerId!;
    await engine.remove(id);
    expect(store.get('alice')?.containerId).toBe(id);
    await supervisor.watchOnce();
    expect((await supervisor.get('alice'))?.status).toBe('running');
    expect([...engine.states.values()].filter((row) => row.running)).toHaveLength(1);
  });

  it('启动两次仍无法判定时为 stopped 且轮询再拉起', async () => {
    let bootRuns = 0;
    const { supervisor, store, engine } = fixtureSupervisor({
      skipAutoBootLog: true,
      webBootWaitTimeoutMs: 80,
      failReadLogsFor: () => bootRuns <= 2,
      onContainerRun: (id, eng) => {
        bootRuns += 1;
        if (bootRuns <= 2) {
          eng.simulateExit(id);
          return;
        }
        eng.setContainerLogs(id, WEB_READY_LOG);
      },
    });
    const view = await supervisor.provision('alice');
    expect(view.status).toBe('stopped');
    expect(view.startFailure).toBeNull();
    expect(store.get('alice')?.containerId).toBeTruthy();
    await supervisor.watchOnce();
    expect((await supervisor.get('alice'))?.status).toBe('running');
    expect([...engine.states.values()].filter((row) => row.running)).toHaveLength(1);
  });

  it('意外退出时读日志失败则再拉起而非 boot_failed', async () => {
    let exitedId: string | null = null;
    const { supervisor, engine } = fixtureSupervisor({
      skipAutoBootLog: true,
      webBootWaitTimeoutMs: 80,
      failReadLogsFor: (id) => id === exitedId,
    });
    await supervisor.provision('alice');
    const id = [...engine.states.keys()][0]!;
    exitedId = id;
    engine.simulateExit(id);
    await supervisor.handleUnexpectedExit('alice');
    expect((await supervisor.get('alice'))?.status).toBe('running');
    expect((await supervisor.get('alice'))?.startFailure).toBeNull();
    expect([...engine.states.values()].filter((row) => row.running)).toHaveLength(1);
  });

  it('boot_failed 后再次 start 可以拉起', async () => {
    const { supervisor, engine } = fixtureSupervisor({
      skipAutoBootLog: true,
      webBootWaitTimeoutMs: 80,
    });
    await supervisor.provision('alice');
    const id = [...engine.states.keys()][0]!;
    engine.simulateExit(id);
    await supervisor.handleUnexpectedExit('alice');
    expect((await supervisor.get('alice'))?.startFailure).toBe('boot_failed');
    const restarted = await supervisor.start('alice');
    expect(restarted.status).toBe('running');
    expect(restarted.startFailure).toBeNull();
    expect([...engine.states.values()].filter((row) => row.running)).toHaveLength(1);
  });

  it('意外退出后拉起失败则 start-failed 且不再自动重试', async () => {
    const { supervisor, engine } = fixtureSupervisor({
      failOnRunAttempt: (_name, attempt) => attempt >= 2,
    });
    await supervisor.provision('alice');
    const id = [...engine.states.keys()][0]!;
    engine.setContainerLogs(id, WEB_READY_LOG);
    engine.simulateExit(id);
    await supervisor.handleUnexpectedExit('alice');
    expect((await supervisor.get('alice'))?.status).toBe('start-failed');
    await supervisor.watchOnce();
    expect((await supervisor.get('alice'))?.status).toBe('start-failed');
    expect(engine.states.size).toBe(0);
  });

  it('停用后并发两次 start 只产生一个容器', async () => {
    const { supervisor, engine } = fixtureSupervisor({ runDelayMs: 40 });
    await supervisor.provision('alice');
    await supervisor.stop('alice');
    await Promise.all([supervisor.start('alice'), supervisor.start('alice')]);
    expect(engine.states.size).toBe(1);
  });

  it('含路径分隔符的用户名拒绝开通', async () => {
    const { supervisor } = fixtureSupervisor();
    await expect(supervisor.provision('../evil')).rejects.toThrow('invalid_username');
    expect(await supervisor.get('../evil')).toBeNull();
  });

  it('容器名使用 sha256 前缀不含用户名原文', async () => {
    const { supervisor, engine } = fixtureSupervisor();
    await supervisor.provision('alice');
    const row = [...engine.states.values()][0]!;
    expect(row.plan.containerName).toBe(cloudContainerName('alice'));
    expect(row.plan.containerName).not.toContain('alice');
  });

  it('缺少运行时 bin.js 时状态为 start-failed', async () => {
    const { supervisor, engine } = fixtureSupervisor({ skipRuntimeBin: true });
    await supervisor.provision('dave');
    expect((await supervisor.get('dave'))?.status).toBe('start-failed');
    expect(engine.states.size).toBe(0);
  });

  it('无已批准记录时不拉起', async () => {
    const { supervisor, engine } = fixtureSupervisor({ approved: false });
    await supervisor.provision('eve');
    expect((await supervisor.get('eve'))?.status).toBe('start-failed');
    expect(engine.states.size).toBe(0);
  });

  it('已有批准记录不依赖桌面版本快照', async () => {
    const { supervisor, engine } = fixtureSupervisor();
    await supervisor.provision('frank');
    expect((await supervisor.get('frank'))?.status).toBe('running');
    expect(engine.states.size).toBe(1);
  });

  it('dsh --version 与已批准版本不同则不拉起', async () => {
    const { supervisor, engine } = fixtureSupervisor({ reportedVersion: '9.9.9' });
    await supervisor.provision('grace');
    expect((await supervisor.get('grace'))?.status).toBe('start-failed');
    expect(engine.states.size).toBe(0);
  });

  it('批准已验收的运行时并保存运行时标识', async () => {
    const { supervisor, approvedStore } = fixtureSupervisor({
      approved: false,
    });
    approvedStore.clear();
    const result = await supervisor.approveRuntime(APPROVED_VERSION, null);
    expect(result.desktopVersion).toBe(APPROVED_VERSION);
    expect(approvedStore.load()?.desktopVersion).toBe(APPROVED_VERSION);
    expect(approvedStore.load()?.verified?.lockSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(supervisor.getApprovedRuntime().desktopVersion).toBe(APPROVED_VERSION);
  });

  it('拉起时挂载已批准版本的运行时子目录', async () => {
    const { supervisor, engine } = fixtureSupervisor();
    await supervisor.provision('alice');
    const mount = [...engine.states.values()][0]?.plan.mounts.find(
      (m) => m.containerPath === '/opt/dsh-runtime',
    );
    expect(mount?.hostPath.replace(/\\/g, '/')).toMatch(/runtime\/0\.2\.2-rc\.5$/);
  });

  it('门闩失败时写入 startFailure，成功拉起后清除', async () => {
    const { supervisor, runtimeDir } = fixtureSupervisor({ skipRuntimeBin: true });
    const failed = await supervisor.provision('hank');
    expect(failed.status).toBe('start-failed');
    expect(failed.startFailure).toBe('cli_missing');
    writeCloudHostRuntimeDir(join(runtimeDir, APPROVED_VERSION));
    const retry = await supervisor.start('hank');
    expect(retry.status).toBe('running');
    expect(retry.startFailure).toBeNull();
  });
});
