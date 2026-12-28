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

/** docker inspect 可确认在跑或已停；失败时不得当成已停 */
export type ContainerRunningState = 'running' | 'stopped' | 'unavailable';

export interface ContainerEngine {
  run(plan: ContainerRunPlan): Promise<{ containerId: string }>;
  stop(containerId: string): Promise<void>;
  remove(containerId: string): Promise<void>;
  isRunning(containerId: string): Promise<boolean>;
  probeRunning(containerId: string): Promise<ContainerRunningState>;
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
function dockerInspectContainerMissing(result: {
  code: number;
  stderr: string;
  stdout: string;
}): boolean {
  if (result.code === 0) return false;
  const text = `${result.stderr}\n${result.stdout}`.toLowerCase();
  return text.includes('no such object') || text.includes('no such container');
}

async function probeDockerRunning(
  runDocker: DockerRunner,
  containerId: string,
): Promise<ContainerRunningState> {
  const result = await runDocker(['inspect', '-f', '{{.State.Running}}', containerId]);
  if (result.code !== 0) {
    return dockerInspectContainerMissing(result) ? 'stopped' : 'unavailable';
  }
  return result.stdout.trim().toLowerCase() === 'true' ? 'running' : 'stopped';
}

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
      return (await probeDockerRunning(runDocker, containerId)) === 'running';
    },
    /** inspect 失败返回 unavailable，不与已停混淆 */
    async probeRunning(containerId) {
      return probeDockerRunning(runDocker, containerId);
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

/** 假引擎 run 后默认写入的启动日志行，使单测不必等待真实 web 就绪 */
export const FAKE_DEFAULT_WEB_BOOT_LOG =
  'dsh web: http://172.20.0.2:18080/?token=test-launch-token\n';

export interface FakeEngineOptions {
  /** 为 false 时 run 不注入 FAKE_DEFAULT_WEB_BOOT_LOG */
  injectDefaultBootLog?: boolean;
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
  /** readLogs 对匹配的容器 id 抛错，模拟 docker logs 失败 */
  failReadLogsFor?: (containerId: string) => boolean;
  /** probeRunning 对匹配的容器 id 返回 unavailable，模拟 inspect 失败 */
  failInspectFor?: (containerId: string) => boolean;
  /** run 登记完成后回调，供单测注入延迟出现的启动日志 */
  onContainerRun?: (containerId: string) => void;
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
      if (options.injectDefaultBootLog !== false) {
        logs.set(containerId, FAKE_DEFAULT_WEB_BOOT_LOG);
      }
      options.onContainerRun?.(containerId);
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
      return (await this.probeRunning(containerId)) === 'running';
    },
    /** 假引擎：登记缺失为已停；failInspectFor 时为 unavailable */
    async probeRunning(containerId) {
      if (options.failInspectFor?.(containerId)) return 'unavailable';
      const row = states.get(containerId);
      if (!row) return 'stopped';
      return row.running ? 'running' : 'stopped';
    },
    /** 假引擎：返回注入的日志或空串 */
    async readLogs(containerId) {
      if (options.failReadLogsFor?.(containerId)) {
        throw new Error('simulated readLogs failure');
      }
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
