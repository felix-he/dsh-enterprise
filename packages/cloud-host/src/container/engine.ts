/**
 * @file 容器引擎抽象
 * @desc 可注入：生产用 Docker CLI；测试用假引擎模拟拉起成功、失败与意外退出。
 *   生产拉起前，同名容器已退出则删除；正在运行的同名容器不删。
 * @author felix-he
 */
import type { ContainerRunPlan } from './docker-spec.js';
import { dockerRunArgs } from './docker-spec.js';

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface ContainerEngine {
  run(plan: ContainerRunPlan): Promise<{ containerId: string }>;
  stop(containerId: string): Promise<void>;
  remove(containerId: string): Promise<void>;
  isRunning(containerId: string): Promise<boolean>;
  readLogs(containerId: string): Promise<string>;
  /**
   * 在运行中容器内执行命令（生产用 docker exec）。
   * user 为 uid:gid 时以该身份执行；省略则沿用镜像用户（防火墙命令必须留在 root）。
   */
  exec(
    containerId: string,
    command: string,
    options?: { user?: string; stdin?: string },
  ): Promise<ExecResult>;
}

export type DockerRunner = (
  args: string[],
  stdin?: string,
) => Promise<{ stdout: string; stderr: string; code: number }>;

/**
 * 登记丢失后，已退出的同名容器仍占着 docker run --name。
 * 只删除已退出的；正在运行的留给后续 run 报冲突，避免误拆仍在服务的 home。
 */
async function releaseStoppedContainer(runDocker: DockerRunner, name: string): Promise<void> {
  const inspect = await runDocker(['inspect', '-f', '{{.State.Running}}', name]);
  if (inspect.code !== 0) return;
  if (inspect.stdout.trim().toLowerCase() === 'true') return;
  const removed = await runDocker(['rm', name]);
  if (removed.code !== 0) {
    throw new Error(removed.stderr || removed.stdout || `docker rm failed (${removed.code})`);
  }
}

/** 使用 docker CLI 的引擎实现 */
export function createDockerCliEngine(runDocker: DockerRunner): ContainerEngine {
  return {
    /** 按运行计划 docker run 并返回容器 id */
    async run(plan) {
      await releaseStoppedContainer(runDocker, plan.containerName);
      const args = dockerRunArgs(plan);
      const result = await runDocker(args);
      if (result.code !== 0) {
        throw new Error(result.stderr || result.stdout || `docker run failed (${result.code})`);
      }
      const id = result.stdout.trim();
      return { containerId: id };
    },
    /** docker stop 指定容器 */
    async stop(containerId) {
      const result = await runDocker(['stop', containerId]);
      if (result.code !== 0) {
        throw new Error(result.stderr || `docker stop failed (${result.code})`);
      }
    },
    /** docker rm 强制删除容器 */
    async remove(containerId) {
      const result = await runDocker(['rm', '-f', containerId]);
      if (result.code !== 0) {
        throw new Error(result.stderr || `docker rm failed (${result.code})`);
      }
    },
    /** 查询容器是否在运行 */
    async isRunning(containerId) {
      const result = await runDocker(['inspect', '-f', '{{.State.Running}}', containerId]);
      if (result.code !== 0) return false;
      return result.stdout.trim().toLowerCase() === 'true';
    },
    /** 读取容器标准输出与错误合并文本 */
    async readLogs(containerId) {
      const result = await runDocker(['logs', containerId]);
      if (result.code !== 0) {
        throw new Error(result.stderr || `docker logs failed (${result.code})`);
      }
      return result.stdout + result.stderr;
    },
    /** 在容器内经 sh -c 执行命令。插件命令传入家目录属主，避免写出 root 独占文件。 */
    async exec(containerId, command, options) {
      const args = ['exec'];
      if (options?.user) args.push('-u', options.user);
      if (options?.stdin !== undefined) args.push('-i');
      args.push(containerId, 'sh', '-c', command);
      const result = await runDocker(args, options?.stdin);
      return {
        code: result.code,
        stdout: result.stdout,
        stderr: result.stderr,
      };
    },
  };
}

export interface FakeContainerState {
  containerId: string;
  plan: ContainerRunPlan;
  running: boolean;
}

export interface FakeEngineOptions {
  /** 对这些容器名（plan.containerName）的 run 直接失败 */
  failContainerNames?: Set<string>;
  /** 按容器名与第几次 run 判定是否模拟拉起失败 */
  failOnRunAttempt?: (containerName: string, attempt: number) => boolean;
  /** 意外退出时通知监督循环 */
  onUnexpectedExit?: (containerId: string) => void;
  /** 模拟 run 耗时，供并发串行单测 */
  runDelayMs?: number;
  /** 容器 id 对应的日志正文 */
  containerLogs?: Map<string, string>;
  /** 对匹配的 exec 命令返回非零退出码 */
  failExecWhen?: (command: string) => boolean;
}

/** 测试用假引擎 */
export function createFakeContainerEngine(options: FakeEngineOptions = {}): ContainerEngine & {
  states: Map<string, FakeContainerState>;
  simulateExit: (containerId: string) => void;
  setContainerLogs: (containerId: string, logText: string) => void;
  execCalls: Array<{ containerId: string; command: string }>;
} {
  const states = new Map<string, FakeContainerState>();
  const runAttempts = new Map<string, number>();
  let seq = 0;

  const logs = options.containerLogs ?? new Map<string, string>();
  const execCalls: Array<{ containerId: string; command: string }> = [];

  const engine: ContainerEngine & {
    states: Map<string, FakeContainerState>;
    simulateExit: (containerId: string) => void;
    setContainerLogs: (containerId: string, logText: string) => void;
    execCalls: Array<{ containerId: string; command: string }>;
  } = {
    execCalls,
    states,
    /** 单测注入某容器的日志正文 */
    setContainerLogs(containerId: string, logText: string) {
      logs.set(containerId, logText);
    },
    /** 模拟容器意外退出并触发回调 */
    simulateExit(containerId: string) {
      const row = states.get(containerId);
      if (!row || !row.running) return;
      row.running = false;
      options.onUnexpectedExit?.(containerId);
    },
    /** 登记假容器并按配置模拟拉起失败 */
    async run(plan) {
      if (options.runDelayMs) {
        await new Promise((resolve) => setTimeout(resolve, options.runDelayMs));
      }
      const attempt = (runAttempts.get(plan.containerName) ?? 0) + 1;
      runAttempts.set(plan.containerName, attempt);
      if (options.failContainerNames?.has(plan.containerName)) {
        throw new Error('simulated start failure');
      }
      if (options.failOnRunAttempt?.(plan.containerName, attempt)) {
        throw new Error('simulated start failure');
      }
      const containerId = `fake-${++seq}`;
      states.set(containerId, { containerId, plan, running: true });
      return { containerId };
    },
    /** 假引擎：标记容器已停 */
    async stop(containerId) {
      const row = states.get(containerId);
      if (row) row.running = false;
    },
    /** 假引擎：从登记表删除容器 */
    async remove(containerId) {
      states.delete(containerId);
    },
    /** 假引擎：查询 running 标记 */
    async isRunning(containerId) {
      return states.get(containerId)?.running ?? false;
    },
    /** 假引擎：返回注入的日志或空串 */
    async readLogs(containerId) {
      return logs.get(containerId) ?? '';
    },
    /** 假引擎：记录命令并按配置模拟退出码 */
    async exec(containerId, command) {
      execCalls.push({ containerId, command });
      const running = states.get(containerId)?.running ?? false;
      if (!running) {
        return { code: 1, stdout: '', stderr: 'container not running' };
      }
      if (options.failExecWhen?.(command)) {
        return { code: 1, stdout: '', stderr: 'simulated exec failure' };
      }
      return { code: 0, stdout: '', stderr: '' };
    },
  };
  return engine;
}
