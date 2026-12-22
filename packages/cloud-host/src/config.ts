/**
 * @file 监督进程配置
 * @desc 自环境变量读取：监听地址、数据目录、token 与分机控制面；homes/runtime、镜像、端口等为代码常量。
 * @author felix-he
 */
import { existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 由 packages/cloud-host/Dockerfile 构建的云 home 默认镜像名 */
export const DEFAULT_CLOUD_HOME_DOCKER_IMAGE = 'dsh-enterprise-cloud-home:node24';

/** 监督进程 HTTP 监听端口（控制面拨号与 /entry-bridge 同源） */
export const CLOUD_HOST_SUPERVISOR_PORT = 3921;

const CLOUD_HOST_ACCOUNT_BASE_PORT = 18080;
const CLOUD_HOST_POLL_INTERVAL_MS = 2000;
const CLOUD_HOST_PUBLISH_HOST = '0.0.0.0';

export interface CloudHostConfig {
  token: string;
  listenHost: string;
  listenPort: number;
  dataDir: string;
  homesDir: string;
  /** 云 home 专用 npm 运行时目录（宿主路径，挂入容器 /opt/dsh-runtime） */
  runtimeDir: string;
  publishHost: string;
  /** 员工浏览器访问云 home 用的内网主机名或 IP；缺省时登录交接失败 */
  browserHost: string | null;
  basePort: number;
  dockerImage: string;
  pollIntervalMs: number;
  controlPlaneUrl: string;
  /** 非空时云 home 容器 docker run 加入该网络，且 home config.json 写入 controlPlaneUrl */
  cloudHomeDockerNetwork: string | null;
}

/** 仓库根目录，相对路径按这里解析，不跟启动时的当前目录走 */
function repoRoot(): string {
  return fileURLToPath(new URL('../../../', import.meta.url));
}

/** 绝对路径原样使用；相对路径拼到仓库根 */
function fromRepo(raw: string): string {
  return isAbsolute(raw) ? raw : join(repoRoot(), raw);
}

/** 读取必填环境变量，缺失时抛错 */
function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`missing env ${name}`);
  return value;
}

/**
 * 从环境变量加载监督进程配置
 */
export function loadCloudHostConfig(): CloudHostConfig {
  const dataDir = fromRepo(process.env.CLOUD_HOST_DATA_DIR?.trim() || join('data', 'cloud-host'));
  const homesDir = join(dataDir, 'homes');
  const runtimeDir = join(dataDir, 'runtime');
  const envListen = process.env.CLOUD_HOST_LISTEN_HOST?.trim() || '127.0.0.1';
  if (envListen.includes('/') || envListen.includes('\\') || /\s/.test(envListen)) {
    throw new Error('CLOUD_HOST_LISTEN_HOST invalid');
  }
  return {
    token: required('CLOUD_HOST_TOKEN'),
    listenHost: envListen,
    listenPort: CLOUD_HOST_SUPERVISOR_PORT,
    dataDir,
    homesDir,
    runtimeDir,
    publishHost: CLOUD_HOST_PUBLISH_HOST,
    browserHost: (() => {
      const raw = process.env.CLOUD_HOST_BROWSER_HOST?.trim();
      if (!raw || raw === '0.0.0.0') return null;
      return raw;
    })(),
    basePort: CLOUD_HOST_ACCOUNT_BASE_PORT,
    dockerImage: DEFAULT_CLOUD_HOME_DOCKER_IMAGE,
    pollIntervalMs: CLOUD_HOST_POLL_INTERVAL_MS,
    controlPlaneUrl: process.env.CLOUD_HOST_CONTROL_PLANE_URL?.trim() || 'http://127.0.0.1:3000',
    cloudHomeDockerNetwork: (() => {
      const raw = process.env.CLOUD_HOME_DOCKER_NETWORK?.trim();
      return raw || null;
    })(),
  };
}

/** 云运行时目录下官方 dsh bin.js 是否存在 */
export function cloudHostRuntimePresent(runtimeDir: string): boolean {
  return existsSync(join(runtimeDir, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js'));
}
