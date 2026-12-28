import { mkdirSync, mkdtempSync } from 'node:fs';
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
import { RegistryStore } from '../../src/homes/registry-store.js';
import { CloudHomeSupervisor } from '../../src/homes/supervisor.js';
import type { SupervisorDeps } from '../../src/homes/supervisor.js';
import { cloudContainerName } from '../../src/homes/username-safety.js';
import { testEgressCoordinator } from '../egress/fixture.js';
import { writeCloudHostRuntimeDir } from '../runtime/fixture.js';
import { createMockRuntimeInstall, unpreparedRuntime } from '../runtime/install-mock.js';
import { DEFAULT_CLOUD_HOME_DOCKER_IMAGE } from '../../src/config.js';

const APPROVED = '0.2.2-rc.5';
const BROWSER_HOST = '192.168.50.10';
const LAUNCH_TOKEN = 'official-launch-token-abc';

function baseDeps(dataDir: string) {
  const homesDir = join(dataDir, 'homes');
  mkdirSync(homesDir, { recursive: true });
  const runtimeDir = join(dataDir, 'runtime');
  mkdirSync(runtimeDir, { recursive: true });
  writeCloudHostRuntimeDir(join(runtimeDir, APPROVED));
  const runtimeInstall = createMockRuntimeInstall({ runtimeRoot: runtimeDir });
  const approvedStore = new ApprovedRuntimeStore(dataDir);
  approvedStore.save({ desktopVersion: APPROVED });
  const store = new RegistryStore(dataDir);
  const engine = createFakeContainerEngine();
  const materializeSource: SupervisorDeps['materializeSource'] = {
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
  };
  return {
    store,
    approvedStore,
    engine,
    homesDir,
    runtimeDir,
    materializeSource,
    runtimeInstall,
  };
}

function makeSupervisor(
  parts: ReturnType<typeof baseDeps>,
  browserHost: string | null,
  options?: { webBootWaitTimeoutMs?: number },
): CloudHomeSupervisor {
  const egress = testEgressCoordinator(parts.engine);
  return new CloudHomeSupervisor({
    store: parts.store,
    approvedStore: parts.approvedStore,
    engine: parts.engine,
    egress,
    homesDir: parts.homesDir,
    runtimeDir: parts.runtimeDir,
    runtimePreparation: unpreparedRuntime,
    runDshVersion: async () => APPROVED,
    publishHost: '0.0.0.0',
    browserHost,
    dockerImage: DEFAULT_CLOUD_HOME_DOCKER_IMAGE,
    basePort: 18080,
    materializeSource: parts.materializeSource,
    materializeDownload: async () => undefined,
    controlPlaneUrl: 'http://127.0.0.1:3000',
    cloudHomeDockerNetwork: null,
    runtimeInstall: parts.runtimeInstall,
    webBootWaitTimeoutMs: options?.webBootWaitTimeoutMs ?? 5_000,
  });
}

function setLaunchLog(
  engine: ReturnType<typeof createFakeContainerEngine>,
  username: string,
  token: string,
  port: number,
) {
  const name = cloudContainerName(username);
  const row = [...engine.states.entries()].find(([, s]) => s.plan.containerName === name);
  if (!row) throw new Error('container missing');
  engine.setContainerLogs(row[0], `dsh web: http://172.20.0.2:${port}/?token=${token}\n`);
}

describe('登录交接 getEntry', () => {
  it('同一账号两次请求 port 一致，url 带官方 token query', async () => {
    const parts = baseDeps(mkdtempSync(join(tmpdir(), 'cloud-entry-')));
    const supervisor = makeSupervisor(parts, BROWSER_HOST);
    await supervisor.provision('alice');
    const port = (await supervisor.get('alice'))!.port;
    setLaunchLog(parts.engine, 'alice', LAUNCH_TOKEN, port);
    const e1 = await supervisor.getEntry('alice');
    const e2 = await supervisor.getEntry('alice');
    expect(e1?.url).toBe(e2?.url);
    const parsed = new URL(e1!.url);
    expect(parsed.hostname).toBe(BROWSER_HOST);
    expect(Number(parsed.port)).toBe(port);
    expect(parsed.searchParams.has('token')).toBe(true);
    expect(parsed.searchParams.get('token')).toBe(LAUNCH_TOKEN);
    expect(e1!.url).not.toContain('/api/');
  });

  it('两账号 port 不同；未登记或读不到令牌返回 null', async () => {
    const parts = baseDeps(mkdtempSync(join(tmpdir(), 'cloud-entry-')));
    const supervisor = makeSupervisor(parts, BROWSER_HOST);
    await supervisor.provision('alice');
    await supervisor.provision('bob');
    setLaunchLog(parts.engine, 'alice', 'alice-token', (await supervisor.get('alice'))!.port);
    setLaunchLog(parts.engine, 'bob', 'bob-token', (await supervisor.get('bob'))!.port);
    const aliceEntry = await supervisor.getEntry('alice');
    const bobEntry = await supervisor.getEntry('bob');
    expect(aliceEntry!.url).not.toBe(bobEntry!.url);
    expect(new URL(aliceEntry!.url).port).not.toBe(new URL(bobEntry!.url).port);
    expect(await supervisor.getEntry('nobody')).toBeNull();
    const parts2 = baseDeps(mkdtempSync(join(tmpdir(), 'cloud-entry-')));
    parts2.engine = createFakeContainerEngine({ injectDefaultBootLog: false });
    const sup2 = makeSupervisor(parts2, BROWSER_HOST, { webBootWaitTimeoutMs: 80 });
    await sup2.provision('carol');
    expect(await sup2.getEntry('carol')).toBeNull();
  });

  it('缺 browserHost 时交接失败', async () => {
    const parts = baseDeps(mkdtempSync(join(tmpdir(), 'cloud-entry-')));
    const supervisor = makeSupervisor(parts, null);
    await supervisor.provision('dave');
    setLaunchLog(parts.engine, 'dave', 't', (await supervisor.get('dave'))!.port);
    expect(await supervisor.getEntry('dave')).toBeNull();
  });

  it('读容器日志抛错时 getEntry 返回 null', async () => {
    const parts = baseDeps(mkdtempSync(join(tmpdir(), 'cloud-entry-')));
    const egress = testEgressCoordinator(parts.engine);
    const supervisor = new CloudHomeSupervisor({
      store: parts.store,
      approvedStore: parts.approvedStore,
      engine: parts.engine,
      egress,
      homesDir: parts.homesDir,
      runtimeDir: parts.runtimeDir,
      runtimePreparation: unpreparedRuntime,
      runDshVersion: async () => APPROVED,
      publishHost: '0.0.0.0',
      browserHost: BROWSER_HOST,
      dockerImage: DEFAULT_CLOUD_HOME_DOCKER_IMAGE,
      basePort: 18080,
      materializeSource: parts.materializeSource,
      materializeDownload: async () => undefined,
      controlPlaneUrl: 'http://127.0.0.1:3000',
      cloudHomeDockerNetwork: null,
      readContainerLogs: async () => {
        throw new Error('docker logs failed (1)');
      },
      runtimeInstall: parts.runtimeInstall,
      webBootWaitTimeoutMs: 80,
    });
    await supervisor.provision('erin');
    await expect(supervisor.getEntry('erin')).resolves.toBeNull();
  });
});

describe('治理视图 entryReady', () => {
  it('容器在跑但日志无令牌时 entryReady 为 false', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'cloud-entry-'));
    const parts = baseDeps(dataDir);
    parts.engine = createFakeContainerEngine({ injectDefaultBootLog: false });
    const supervisor = makeSupervisor(parts, BROWSER_HOST, { webBootWaitTimeoutMs: 80 });
    await supervisor.provision('alice');
    expect((await supervisor.get('alice'))?.entryReady).toBe(false);
    const listed = await supervisor.list();
    expect(listed.find((row) => row.username === 'alice')?.entryReady).toBe(false);
  });

  it('日志有令牌时 entryReady 为 true', async () => {
    const parts = baseDeps(mkdtempSync(join(tmpdir(), 'cloud-entry-')));
    const supervisor = makeSupervisor(parts, BROWSER_HOST);
    await supervisor.provision('alice');
    const port = (await supervisor.get('alice'))!.port;
    setLaunchLog(parts.engine, 'alice', LAUNCH_TOKEN, port);
    expect((await supervisor.get('alice'))?.entryReady).toBe(true);
    const listed = await supervisor.list();
    expect(listed.find((row) => row.username === 'alice')?.entryReady).toBe(true);
  });

  it('非 running 时不读容器日志', async () => {
    const parts = baseDeps(mkdtempSync(join(tmpdir(), 'cloud-entry-')));
    const readLogs = vi.fn(async () => 'dsh web: http://127.0.0.1:1/?token=t\n');
    const egress = testEgressCoordinator(parts.engine);
    const supervisor = new CloudHomeSupervisor({
      store: parts.store,
      approvedStore: parts.approvedStore,
      engine: parts.engine,
      egress,
      homesDir: parts.homesDir,
      runtimeDir: parts.runtimeDir,
      runtimePreparation: unpreparedRuntime,
      runDshVersion: async () => APPROVED,
      publishHost: '0.0.0.0',
      browserHost: BROWSER_HOST,
      dockerImage: DEFAULT_CLOUD_HOME_DOCKER_IMAGE,
      basePort: 18080,
      materializeSource: parts.materializeSource,
      materializeDownload: async () => undefined,
      controlPlaneUrl: 'http://127.0.0.1:3000',
      cloudHomeDockerNetwork: null,
      readContainerLogs: readLogs,
      runtimeInstall: parts.runtimeInstall,
    });
    await supervisor.provision('fay');
    await supervisor.stop('fay');
    readLogs.mockClear();
    expect((await supervisor.get('fay'))?.entryReady).toBe(false);
    await supervisor.list();
    expect(readLogs).not.toHaveBeenCalled();
  });
});
