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
import { writeCloudPluginRequest } from '../../src/plugin/request-file.js';
import { testEgressCoordinator } from '../egress/fixture.js';
import { writeCloudHostRuntimeDir } from '../runtime/fixture.js';
import { createMockRuntimeInstall, unpreparedRuntime } from '../runtime/install-mock.js';
import { DEFAULT_CLOUD_HOME_DOCKER_IMAGE } from '../../src/config.js';

const APPROVED_VERSION = '0.2.2-rc.5';

function pluginCliExecCalls(engine: ReturnType<typeof createFakeContainerEngine>) {
  return engine.execCalls.filter((c) => !c.command.includes('DSH Cloud Home Egress'));
}

function fixtureSupervisor(
  fetchPublishedCliTar: (entryName: string) => Promise<Buffer | null> = async () =>
    Buffer.from('tar'),
) {
  const dataDir = mkdtempSync(join(tmpdir(), 'cloud-host-plugin-'));
  const homesDir = join(dataDir, 'homes');
  mkdirSync(homesDir, { recursive: true });
  const runtimeDir = join(dataDir, 'runtime');
  mkdirSync(runtimeDir, { recursive: true });
  writeCloudHostRuntimeDir(join(runtimeDir, APPROVED_VERSION), {
    npmrc: 'registry=https://registry.example.com/\n',
  });
  const runtimeInstall = createMockRuntimeInstall({ runtimeRoot: runtimeDir });
  const approvedStore = new ApprovedRuntimeStore(dataDir);
  approvedStore.save({ desktopVersion: APPROVED_VERSION });
  const store = new RegistryStore(dataDir);
  const engine = createFakeContainerEngine();
  const egress = testEgressCoordinator(engine);
  const supervisor = new CloudHomeSupervisor({
    store,
    approvedStore,
    engine,
    egress,
    homesDir,
    runtimeDir,
    runtimePreparation: unpreparedRuntime,
    runDshVersion: async () => APPROVED_VERSION,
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
    fetchPublishedCliTar,
    controlPlaneUrl: 'http://127.0.0.1:3000',
    cloudHomeDockerNetwork: null,
    runtimeInstall,
  });
  return { supervisor, engine, store, homesDir, dataDir };
}

describe('cloud home plugin action', () => {
  it('install 不为 npm 开 egress 窗口；remove 期间也不开', async () => {
    const { supervisor, engine } = fixtureSupervisor();
    await supervisor.provision('alice');
    const egressBefore = engine.execCalls.filter((c) =>
      c.command.includes('DSH Cloud Home Egress'),
    ).length;
    await supervisor.pluginAction('alice', {
      mode: 'direct',
      operation: 'install',
      entryName: 'demo-pkg',
      packageName: 'demo-pkg',
    });
    const egressAfterInstall = engine.execCalls.filter((c) =>
      c.command.includes('DSH Cloud Home Egress'),
    ).length;
    expect(egressAfterInstall - egressBefore).toBeLessThan(2);
    expect(engine.execCalls.some((c) => c.command.includes(' add '))).toBe(true);

    await supervisor.pluginAction('alice', {
      mode: 'direct',
      operation: 'remove',
      entryName: 'demo-pkg',
      packageName: 'demo-pkg',
    });
    const egressAfterRemove = engine.execCalls.filter((c) =>
      c.command.includes('DSH Cloud Home Egress'),
    ).length;
    expect(egressAfterRemove - egressAfterInstall).toBeLessThan(2);
    expect(engine.execCalls.some((c) => c.command.includes(' remove '))).toBe(true);
  });

  it('nonce 不一致时不执行 CLI', async () => {
    const { supervisor, engine, homesDir } = fixtureSupervisor();
    await supervisor.provision('alice');
    writeCloudPluginRequest(join(homesDir, 'alice'), {
      operation: 'remove',
      entryName: 'demo-pkg',
      nonce: 'nonce-a',
      createdAt: new Date().toISOString(),
    });
    await expect(
      supervisor.pluginAction('alice', { mode: 'nonce', nonce: 'nonce-b' }),
    ).rejects.toMatchObject({ code: 'nonce_mismatch' });
    expect(pluginCliExecCalls(engine).length).toBe(0);
  });

  it('控制面没有已发布包时 install 拒绝', async () => {
    const { supervisor, engine } = fixtureSupervisor(async () => null);
    await supervisor.provision('alice');
    await expect(
      supervisor.pluginAction('alice', {
        mode: 'direct',
        operation: 'install',
        entryName: 'missing-pkg',
        packageName: 'missing-pkg',
      }),
    ).rejects.toMatchObject({ code: 'not_published' });
    expect(pluginCliExecCalls(engine).length).toBe(0);
  });

  it('未在跑的 home 拒绝装卸且不新开容器', async () => {
    const { supervisor, engine } = fixtureSupervisor();
    await supervisor.provision('alice');
    await supervisor.stop('alice');
    await expect(
      supervisor.pluginAction('alice', {
        mode: 'direct',
        operation: 'remove',
        entryName: 'demo-pkg',
        packageName: 'demo-pkg',
      }),
    ).rejects.toMatchObject({ code: 'container_not_running' });
    expect((await supervisor.get('alice'))?.status).toBe('stopped');
    expect(engine.states.size).toBe(0);
    expect(pluginCliExecCalls(engine).length).toBe(0);
  });

  it('两个账号只重启被操作的那一个', async () => {
    const { supervisor, engine, store } = fixtureSupervisor();
    await supervisor.provision('alice');
    await supervisor.provision('bob');
    const bobId = store.get('bob')?.containerId;
    expect(bobId).toBeTruthy();
    const runCountBefore = [...engine.states.keys()].length;
    await supervisor.pluginAction('alice', {
      mode: 'direct',
      operation: 'install',
      entryName: 'demo-pkg',
      packageName: 'demo-pkg',
    });
    expect(await engine.isRunning(bobId!)).toBe(true);
    expect(engine.states.size).toBeGreaterThanOrEqual(runCountBefore);
  });
});
