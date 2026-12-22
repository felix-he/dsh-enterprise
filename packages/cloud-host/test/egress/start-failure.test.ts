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
import { testEgressCoordinator } from './fixture.js';
import { writeCloudHostRuntimeDir } from '../runtime/fixture.js';
import { createMockRuntimeInstall, unpreparedRuntime } from '../runtime/install-mock.js';
import { DEFAULT_CLOUD_HOME_DOCKER_IMAGE } from '../../src/config.js';

const APPROVED_VERSION = '0.2.2-rc.5';

describe('egress apply on start', () => {
  it('出口脚本失败时回收容器并记 start-failed', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'cloud-host-egress-fail-'));
    const homesDir = join(dataDir, 'homes');
    mkdirSync(homesDir, { recursive: true });
    const runtimeDir = join(dataDir, 'runtime');
    mkdirSync(runtimeDir, { recursive: true });
    writeCloudHostRuntimeDir(join(runtimeDir, APPROVED_VERSION));
    const runtimeInstall = createMockRuntimeInstall({ runtimeRoot: runtimeDir });
    const approvedStore = new ApprovedRuntimeStore(dataDir);
    approvedStore.save({ desktopVersion: APPROVED_VERSION });
    const store = new RegistryStore(dataDir);
    const engine = createFakeContainerEngine({
      failExecWhen: (cmd) => cmd.includes('DSH Cloud Home Egress'),
    });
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
      controlPlaneUrl: 'http://127.0.0.1:3000',
      cloudHomeDockerNetwork: null,
      runtimeInstall,
    });
    const view = await supervisor.provision('alice');
    expect(view.status).toBe('start-failed');
    expect(view.startFailure).toBe('egress_failed');
    expect(view.runningVersion).toBeNull();
    expect(engine.states.size).toBe(0);
  });
});
