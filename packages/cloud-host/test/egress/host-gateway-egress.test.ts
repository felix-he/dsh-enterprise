import { describe, expect, it, vi } from 'vitest';
import { buildContainerRunPlan } from '../../src/container/docker-spec.js';
import { createFakeContainerEngine } from '../../src/container/engine.js';
import { DEFAULT_CLOUD_HOME_DOCKER_IMAGE } from '../../src/config.js';
import { ContainerEgressCoordinator } from '../../src/egress/coordinator.js';
import type { CloudHomeRecord } from '../../src/homes/types.js';

async function runningRecord(): Promise<{
  engine: ReturnType<typeof createFakeContainerEngine>;
  record: CloudHomeRecord;
}> {
  const engine = createFakeContainerEngine();
  const plan = buildContainerRunPlan({
    containerName: 'dsh-cloud-test',
    image: DEFAULT_CLOUD_HOME_DOCKER_IMAGE,
    homeHostPath: '/data/homes/alice',
    dshRuntimeHostPath: '/data/runtime',
    publishHost: '127.0.0.1',
    port: 18080,
  });
  const { containerId } = await engine.run(plan);
  return {
    engine,
    record: {
      username: 'alice',
      port: 18080,
      homeHostPath: '/data/homes/alice',
      containerId,
      status: 'running',
      deactivated: false,
      runningVersion: null,
      provisionedAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  };
}

describe('回环控制面的出站例外', () => {
  it('未入编排网络时在容器内解析网关，不采用监督进程解析出的地址', async () => {
    const { engine, record } = await runningRecord();
    const resolveHostLiteral = vi.fn(async () => ['192.168.10.89']);
    const egress = new ContainerEgressCoordinator({
      engine,
      controlPlaneUrl: 'http://127.0.0.1:3000',
      dockerNetwork: null,
      resolveHostLiteral,
    });
    await egress.applyForRecord(record);
    expect(resolveHostLiteral).not.toHaveBeenCalled();
    const cmd = engine.execCalls.at(-1)?.command ?? '';
    const getent = cmd.indexOf("getent ahosts 'host.docker.internal'");
    const drop = cmd.indexOf('-d 192.168.0.0/16 -j DROP');
    expect(getent).toBeGreaterThan(-1);
    expect(drop).toBeGreaterThan(getent);
    expect(cmd).not.toContain('192.168.10.89');
  });

  it('编排网络上仍按控制面原地址在监督进程侧解析', async () => {
    const { engine, record } = await runningRecord();
    const resolveHostLiteral = vi.fn(async () => ['10.1.2.3']);
    const egress = new ContainerEgressCoordinator({
      engine,
      controlPlaneUrl: 'http://server:3000',
      dockerNetwork: 'dsh-enterprise_default',
      resolveHostLiteral,
    });
    await egress.applyForRecord(record);
    expect(resolveHostLiteral).toHaveBeenCalledWith('server:3000');
    const cmd = engine.execCalls.at(-1)?.command ?? '';
    expect(cmd).toContain('-d 10.1.2.3 -j ACCEPT');
    expect(cmd).not.toContain('getent hosts');
  });
});
