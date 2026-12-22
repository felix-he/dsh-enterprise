import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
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
import { ContainerEgressCoordinator } from '../../src/egress/coordinator.js';
import { writeCloudHostRuntimeDir } from '../runtime/fixture.js';
import { createMockRuntimeInstall, unpreparedRuntime } from '../runtime/install-mock.js';
import { DEFAULT_CLOUD_HOME_DOCKER_IMAGE } from '../../src/config.js';
import {
  renderLlmPiAiUserEntry,
  STANDARD_HEADER,
  type PatchProviderInput,
} from '@dsh-enterprise/shared';

const APPROVED_VERSION = '0.2.2-rc.5';

function createEgressCoordinator(
  engine: ReturnType<typeof createFakeContainerEngine>,
  controlPlaneUrl = 'http://cp.example.com:3000',
) {
  return new ContainerEgressCoordinator({
    engine,
    controlPlaneUrl,
    resolveHostLiteral: async (literal) => {
      if (literal.includes('cp.')) return ['198.51.100.40'];
      return [];
    },
  });
}

function fixtureSupervisor() {
  const dataDir = mkdtempSync(join(tmpdir(), 'cloud-host-egress-'));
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
  const egress = createEgressCoordinator(engine);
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
    fetchPublishedCliTar: async () => Buffer.from('tar'),
    controlPlaneUrl: 'http://127.0.0.1:3000',
    cloudHomeDockerNetwork: null,
    runtimeInstall,
  });
  return { supervisor, engine, store, homesDir, egress };
}

function lastEgressScript(
  engine: ReturnType<typeof createFakeContainerEngine>,
): string | undefined {
  return engine.execCalls.filter((c) => c.command.includes('DSH Cloud Home Egress')).at(-1)
    ?.command;
}

describe('egress apply timing', () => {
  it('拉起后下发私网拒绝与公网放行脚本', async () => {
    const { supervisor, engine } = fixtureSupervisor();
    await supervisor.provision('alice');
    const cmd = lastEgressScript(engine);
    expect(cmd).toBeDefined();
    expect(cmd).toContain('-P OUTPUT DROP');
    expect(cmd).toContain('-d 10.0.0.0/8 -j DROP');
    expect(cmd).toContain('iptables -A OUTPUT -j ACCEPT');
    expect(cmd).toContain('-d 198.51.100.40 -j ACCEPT');
    expect(cmd).not.toContain('DSH-ALLOW-');
  });

  it('物化后防火墙不因模型地址多开 IP', async () => {
    const { supervisor, engine, homesDir } = fixtureSupervisor();
    await supervisor.provision('alice');
    engine.execCalls.length = 0;
    const patchDir = join(homesDir, 'alice', 'profiles', 'web');
    mkdirSync(patchDir, { recursive: true });
    const provider: PatchProviderInput = {
      providerId: 'openai',
      displayName: 'OpenAI',
      protocol: 'openai-completions',
      baseUrl: 'https://model.example.com/v1',
      apiKeyEnv: 'OPENAI_API_KEY',
      models: [{ id: 'gpt-4o' }],
    };
    writeFileSync(
      join(patchDir, 'cordis.patch.yml'),
      [...STANDARD_HEADER, renderLlmPiAiUserEntry([provider])].join('\n\n') + '\n',
    );
    await supervisor.materialize('alice', {
      serverUrl: 'http://127.0.0.1',
      signingPublicKey: '',
      trustedPublicKeys: [],
      artifact: null,
      presets: [],
      modelProfile: { catalogProviders: [], customProviders: [] },
      deepseekApiKey: null,
      account: { username: 'test', displayName: null },
      credentials: {},
    });
    const cmd = lastEgressScript(engine);
    expect(cmd).toBeDefined();
    expect(cmd).not.toMatch(/model\.example/);
    expect(cmd).not.toContain('198.51.100.30');
  });

  it('插件安装不因 registry 读不到而失败；不为 npm 多开 egress 窗口', async () => {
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
    const egressAfter = engine.execCalls.filter((c) =>
      c.command.includes('DSH Cloud Home Egress'),
    ).length;
    expect(egressAfter).toBeLessThanOrEqual(egressBefore + 1);
    expect(egressAfter - egressBefore).toBeLessThan(2);
    const installEgress = engine.execCalls
      .slice(egressBefore)
      .filter((c) => c.command.includes('DSH Cloud Home Egress'));
    for (const call of installEgress) {
      expect(call.command).not.toContain('DSH-ALLOW-');
      expect(call.command).toContain('-d 10.0.0.0/8 -j DROP');
    }
    expect(engine.execCalls.some((c) => c.command.includes(' add '))).toBe(true);
  });
});
