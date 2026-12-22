/**
 * @file Docker CLI 引擎按容器名拉起
 * @desc 同名容器已退出时先删除再 run；不存在或仍在运行时不删除。
 * @author felix-he
 */
import { describe, expect, it } from 'vitest';
import { createDockerCliEngine } from '../../src/container/engine.js';
import { buildContainerRunPlan } from '../../src/container/docker-spec.js';
import { DEFAULT_CLOUD_HOME_DOCKER_IMAGE } from '../../src/config.js';

const plan = buildContainerRunPlan({
  containerName: 'dsh-cloud-deadbeef',
  image: DEFAULT_CLOUD_HOME_DOCKER_IMAGE,
  homeHostPath: '/data/homes/admin',
  dshRuntimeHostPath: '/data/runtime',
  publishHost: '0.0.0.0',
  port: 18080,
});

describe('docker run 同名容器', () => {
  it('已退出时先 rm 再 run', async () => {
    const calls: string[][] = [];
    const engine = createDockerCliEngine(async (args) => {
      calls.push(args);
      if (args[0] === 'inspect') return { code: 0, stdout: 'false\n', stderr: '' };
      if (args[0] === 'rm') return { code: 0, stdout: '', stderr: '' };
      return { code: 0, stdout: 'new-id\n', stderr: '' };
    });
    await expect(engine.run(plan)).resolves.toEqual({ containerId: 'new-id' });
    expect(calls.map((args) => args[0])).toEqual(['inspect', 'rm', 'run']);
    expect(calls[1]).toEqual(['rm', plan.containerName]);
  });

  it('没有同名容器时直接 run', async () => {
    const calls: string[][] = [];
    const engine = createDockerCliEngine(async (args) => {
      calls.push(args);
      if (args[0] === 'inspect') return { code: 1, stdout: '', stderr: 'No such container' };
      return { code: 0, stdout: 'new-id\n', stderr: '' };
    });
    await expect(engine.run(plan)).resolves.toEqual({ containerId: 'new-id' });
    expect(calls.map((args) => args[0])).toEqual(['inspect', 'run']);
  });

  it('仍在运行时不删除', async () => {
    const calls: string[][] = [];
    const engine = createDockerCliEngine(async (args) => {
      calls.push(args);
      if (args[0] === 'inspect') return { code: 0, stdout: 'true\n', stderr: '' };
      return { code: 0, stdout: 'new-id\n', stderr: '' };
    });
    await engine.run(plan);
    expect(calls.map((args) => args[0])).toEqual(['inspect', 'run']);
  });
});
