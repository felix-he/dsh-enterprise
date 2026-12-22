import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { CloudHomeMaterializePayload } from '@dsh-enterprise/shared';
import { ApprovedRuntimeStore } from '../../src/runtime/approved-runtime-store.js';
import { createFakeContainerEngine } from '../../src/container/engine.js';
import type { IdleProbe } from '../../src/homes/idle-probe.js';
import { RegistryStore } from '../../src/homes/registry-store.js';
import { CloudHomeSupervisor } from '../../src/homes/supervisor.js';
import { testEgressCoordinator } from '../egress/fixture.js';
import { writeCloudHostRuntimeDir } from '../runtime/fixture.js';
import { createMockRuntimeInstall, unpreparedRuntime } from '../runtime/install-mock.js';
import { DEFAULT_CLOUD_HOME_DOCKER_IMAGE } from '../../src/config.js';

const APPROVED_VERSION = '0.2.2-rc.5';

vi.mock('@dsh-enterprise/shared', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@dsh-enterprise/shared')>();
  return {
    ...mod,
    runCloudHomeMaterialize: vi.fn(async () => ({ ok: true as const })),
  };
});

const payload: CloudHomeMaterializePayload = {
  serverUrl: 'http://127.0.0.1',
  signingPublicKey: 'x',
  trustedPublicKeys: ['x'],
  artifact: null,
  presets: [],
  modelProfile: { catalogProviders: [], customProviders: [] },
  deepseekApiKey: null,
  account: { username: 'test', displayName: null },
  credentials: { enterpriseKb: 'kb' },
};

function fixture(idle: IdleProbe) {
  const dataDir = mkdtempSync(join(tmpdir(), 'cloud-mat-'));
  const runtimeDir = join(dataDir, 'runtime');
  mkdirSync(runtimeDir, { recursive: true });
  writeCloudHostRuntimeDir(join(runtimeDir, APPROVED_VERSION));
  const runtimeInstall = createMockRuntimeInstall({ runtimeRoot: runtimeDir });
  const store = new RegistryStore(dataDir);
  const approvedStore = new ApprovedRuntimeStore(dataDir);
  approvedStore.save({ desktopVersion: APPROVED_VERSION });
  const engine = createFakeContainerEngine();
  const egress = testEgressCoordinator(engine);
  const supervisor = new CloudHomeSupervisor({
    store,
    approvedStore,
    engine,
    egress,
    homesDir: join(dataDir, 'homes'),
    runtimeDir,
    runtimePreparation: unpreparedRuntime,
    runDshVersion: async () => APPROVED_VERSION,
    publishHost: '0.0.0.0',
    browserHost: '10.0.0.5',
    dockerImage: DEFAULT_CLOUD_HOME_DOCKER_IMAGE,
    basePort: 19080,
    materializeSource: { fetch: async () => payload },
    materializeDownload: async () => undefined,
    idleProbe: idle,
    controlPlaneUrl: 'http://127.0.0.1:3000',
    cloudHomeDockerNetwork: null,
    runtimeInstall,
  });
  return { supervisor, engine, store };
}

describe('云 home 物化与空闲重启', () => {
  it('进程在跑且有回合时不重启，记 pendingMaterializeRestart', async () => {
    const idle: IdleProbe = { hasActiveAgentTurn: async () => true };
    const { supervisor, engine, store } = fixture(idle);
    await supervisor.provision('alice');
    expect(engine.states.size).toBe(1);
    await supervisor.materialize('alice', payload);
    const record = store.get('alice');
    expect(record?.pendingMaterializeRestart).toBe(true);
    expect((await supervisor.get('alice'))?.status).toBe('running');
    expect(engine.states.size).toBe(1);
  });

  it('物化后出口下发失败时向调用方报错，容器仍在跑', async () => {
    let egressExec = 0;
    const idle: IdleProbe = { hasActiveAgentTurn: async () => false };
    const dataDir = mkdtempSync(join(tmpdir(), 'cloud-mat-egress-'));
    const runtimeDir = join(dataDir, 'runtime');
    mkdirSync(runtimeDir, { recursive: true });
    writeCloudHostRuntimeDir(join(runtimeDir, APPROVED_VERSION));
    const runtimeInstall = createMockRuntimeInstall({ runtimeRoot: runtimeDir });
    const store = new RegistryStore(dataDir);
    const approvedStore = new ApprovedRuntimeStore(dataDir);
    approvedStore.save({ desktopVersion: APPROVED_VERSION });
    const engine = createFakeContainerEngine({
      failExecWhen: (cmd) => {
        if (!cmd.includes('DSH Cloud Home Egress')) return false;
        egressExec += 1;
        return egressExec > 1;
      },
    });
    const egress = testEgressCoordinator(engine);
    const supervisor = new CloudHomeSupervisor({
      store,
      approvedStore,
      engine,
      egress,
      homesDir: join(dataDir, 'homes'),
      runtimeDir,
      runtimePreparation: unpreparedRuntime,
      runDshVersion: async () => APPROVED_VERSION,
      publishHost: '0.0.0.0',
      browserHost: '10.0.0.5',
      dockerImage: DEFAULT_CLOUD_HOME_DOCKER_IMAGE,
      basePort: 19080,
      materializeSource: { fetch: async () => payload },
      materializeDownload: async () => undefined,
      idleProbe: idle,
      controlPlaneUrl: 'http://127.0.0.1:3000',
      cloudHomeDockerNetwork: null,
      runtimeInstall,
    });
    await supervisor.provision('alice');
    const containerId = store.get('alice')?.containerId;
    expect(containerId).toBeTruthy();
    await expect(supervisor.materialize('alice', payload)).rejects.toThrow('egress_apply_failed');
    expect((await supervisor.get('alice'))?.status).toBe('running');
    expect(await engine.isRunning(containerId!)).toBe(true);
    expect(engine.states.size).toBe(1);
  });

  it('手动物化后探针变空闲时轮询触发重启', async () => {
    let active = true;
    const idle: IdleProbe = { hasActiveAgentTurn: async () => active };
    const { supervisor, engine } = fixture(idle);
    await supervisor.provision('alice');
    await supervisor.materialize('alice', payload);
    expect(engine.states.size).toBe(1);
    active = false;
    await supervisor.watchOnce();
    expect((await supervisor.get('alice'))?.status).toBe('running');
    expect(engine.states.size).toBe(1);
  });
});
