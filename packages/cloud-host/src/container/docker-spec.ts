/**
 * @file 容器运行规格（纯函数）
 * @desc 一账号一容器：只挂该 home（可写）与云运行时目录（只读），环境变量 DSH_HOME 与 DSH_ENT_DIR，发布内网端口，禁止 restart always。
 * @author felix-he
 */
import { CLOUD_HOME_HOST_GATEWAY_ARG } from './host-gateway.js';

export const CLOUD_HOME_CONTAINER_PATH = '/dsh-home';
/** 容器内企业壳根（config.json 所在目录，与 home 内 .dsh-enterprise 一致） */
export const CLOUD_HOME_ENT_DIR_CONTAINER_PATH = `${CLOUD_HOME_CONTAINER_PATH}/.dsh-enterprise`;
export const CLOUD_RUNTIME_CONTAINER_PATH = '/opt/dsh-runtime';
export const CLOUD_RUNTIME_DSH_BIN = `${CLOUD_RUNTIME_CONTAINER_PATH}/node_modules/@deepseek-ai/dsh/lib/bin.js`;

export interface VolumeMount {
  hostPath: string;
  containerPath: string;
  readonly: boolean;
}

export interface PortPublish {
  publishHost: string;
  hostPort: number;
  containerPort: number;
}

export interface ContainerRunPlan {
  containerName: string;
  image: string;
  env: Record<string, string>;
  mounts: VolumeMount[];
  port: PortPublish;
  /** 验收容器只接受容器内部的 Web 探测。 */
  publishPort?: boolean;
  entryCommand: string;
  /** Docker --cap-add 列表（出站 iptables 需要 NET_ADMIN） */
  capAdd: string[];
  /** Docker --restart 取值；监督停用后不得为 always */
  restartPolicy: 'no';
  /** 非空时 docker run 加 --network（置于镜像名之前） */
  dockerNetwork?: string;
  /** 为 true 时在镜像名之前加 --add-host=host.docker.internal:host-gateway */
  hostGateway?: boolean;
}

/** 容器内 dsh 与 pnpm 可执行文件搜索路径 */
const CONTAINER_PATH_EXPORT =
  'export PATH="/opt/dsh-runtime/node_modules/.bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"';

/**
 * 裸 IPv4 或普通主机名。
 * 只允许字母数字、点、连字符，且不能以点或连字符开头、结尾。
 * 斜杠、反斜杠、空白、引号、分号、美元符号、反引号、冒号都不匹配，因此带端口和 IPv6 会直接拒绝。
 */
const BARE_BROWSER_HOST = /^[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/;

/**
 * 浏览器 Host 转成官方 --trusted-host 权威（host:port）。
 * 去空白后为空或 0.0.0.0 时不传；非法形状抛 invalid_browser_host，不拼进 shell。
 */
function browserTrustedAuthority(
  browserHost: string | null | undefined,
  port: number,
): string | null {
  if (browserHost == null) return null;
  const host = browserHost.trim();
  if (host === '' || host === '0.0.0.0') return null;
  if (!BARE_BROWSER_HOST.test(host)) throw new Error('invalid_browser_host');
  return `${host}:${port}`;
}

/** 有权威时在 --port 后追加已转义的 --trusted-host；空值不加参数 */
function trustedHostFlag(trustedAuthority?: string | null): string {
  if (trustedAuthority == null || trustedAuthority === '') return '';
  const escaped = trustedAuthority.replace(/'/g, "'\\''");
  return ` --trusted-host '${escaped}'`;
}

/**
 * 生成容器内启动命令：取非回环 IPv4 后执行官方 web profile。
 * 物化后的 profiles/web/package.json 存在时，在 root + HOME=/root 下先跑官方 plugin install；挂载目录属主（home_uid）非 root 时再把安装产生的 root 文件 chown 回该属主，属主已是 root 则跳过整颗 home 的 chown。
 * 安装带 --no-frozen-lockfile：物化或插件装卸后 package.json 与 pnpm-lock.yaml 可能不一致，CI 下 pnpm 默认冻结锁文件，必须允许按当前清单改锁文件。
 * 安装前先 rm -f package.json.lock 与 .plugin-manager/run.json：上次进程被杀后写锁与安装运行态会留在挂载 home 上，新容器 PID 可能与锁内或 run.json 记录的 PID 相同，官方不抢占或会认为安装仍在进行；否则会空等或立即失败，监督进程反复拆容器。
 * trustedAuthority 非空时，两条 node 启动都在 --port 后追加 --trusted-host，让浏览器 Host 通过官方校验。
 * @param port 容器内监听端口（与发布端口一致）
 * @param dshBinPath 容器内 dsh 入口 bin.js 绝对路径
 * @param trustedAuthority 浏览器访问权威 host:port；空则不追加
 */
export function buildWebEntryCommand(
  port: number,
  dshBinPath: string = CLOUD_RUNTIME_DSH_BIN,
  trustedAuthority?: string | null,
): string {
  const portText = String(port);
  const binEscaped = dshBinPath.replace(/'/g, "'\\''");
  const trustedFlag = trustedHostFlag(trustedAuthority);
  const profilePkg = `${CLOUD_HOME_CONTAINER_PATH}/profiles/web/package.json`;
  const profilePkgLock = `${CLOUD_HOME_CONTAINER_PATH}/profiles/web/package.json.lock`;
  const profilePluginRunJson = `${CLOUD_HOME_CONTAINER_PATH}/profiles/web/.plugin-manager/run.json`;
  return [
    CONTAINER_PATH_EXPORT,
    'ip=$(ip -4 -o addr show scope global 2>/dev/null | awk "{print \\$4}" | cut -d/ -f1 | grep -v "^127\\." | head -n1)',
    'if [ -z "$ip" ]; then exit 1; fi',
    `home_uid=$(stat -c %u ${CLOUD_HOME_CONTAINER_PATH})`,
    `home_gid=$(stat -c %g ${CLOUD_HOME_CONTAINER_PATH})`,
    `if [ -f ${profilePkg} ]; then rm -f ${profilePkgLock} ${profilePluginRunJson}; HOME=/root node '${binEscaped}' plugin --profile web install --no-frozen-lockfile || exit 1; if [ "$home_uid" != 0 ]; then chown -R "$home_uid:$home_gid" ${CLOUD_HOME_CONTAINER_PATH} || exit 1; fi; fi`,
    `if [ -f ${CLOUD_HOME_CONTAINER_PATH}/.credentials.yaml ]; then if [ "$home_uid" != 0 ]; then chown "$home_uid:$home_gid" ${CLOUD_HOME_CONTAINER_PATH}/.credentials.yaml || exit 1; fi; chmod 600 ${CLOUD_HOME_CONTAINER_PATH}/.credentials.yaml || exit 1; fi`,
    `export HOME=${CLOUD_HOME_CONTAINER_PATH}`,
    `if [ "$home_uid" != 0 ]; then exec setpriv --reuid="$home_uid" --regid="$home_gid" --clear-groups --inh-caps=-all node '${binEscaped}' --profile web --no-open --host "$ip" --port ${portText}${trustedFlag}; fi`,
    `exec node '${binEscaped}' --profile web --no-open --host "$ip" --port ${portText}${trustedFlag}`,
  ].join('; ');
}

/**
 * 构造单账号云 home 容器的运行计划
 */
export function buildContainerRunPlan(input: {
  containerName: string;
  image: string;
  homeHostPath: string;
  dshRuntimeHostPath: string;
  publishHost: string;
  port: number;
  /** 员工浏览器访问的主机；空或 0.0.0.0 时不传 --trusted-host */
  browserHost?: string | null;
  /** 非空时加入该 Docker 网络（与 CLOUD_HOME_DOCKER_NETWORK 同源） */
  dockerNetwork?: string | null;
  /** 本机回环控制面时让容器解析 host.docker.internal */
  hostGateway?: boolean;
}): ContainerRunPlan {
  const dockerNetwork = input.dockerNetwork?.trim() || undefined;
  return {
    containerName: input.containerName,
    image: input.image,
    env: {
      DSH_HOME: CLOUD_HOME_CONTAINER_PATH,
      DSH_ENT_DIR: CLOUD_HOME_ENT_DIR_CONTAINER_PATH,
      // pnpm 10.16 只在 CI 为真时跳过清空 node_modules 的确认；npm_config_confirm_modules_purge 不被安装路径读取。
      CI: 'true',
    },
    mounts: [
      { hostPath: input.homeHostPath, containerPath: CLOUD_HOME_CONTAINER_PATH, readonly: false },
      {
        hostPath: input.dshRuntimeHostPath,
        containerPath: CLOUD_RUNTIME_CONTAINER_PATH,
        readonly: true,
      },
    ],
    port: {
      publishHost: input.publishHost,
      hostPort: input.port,
      containerPort: input.port,
    },
    entryCommand: buildWebEntryCommand(
      input.port,
      CLOUD_RUNTIME_DSH_BIN,
      browserTrustedAuthority(input.browserHost, input.port),
    ),
    capAdd: ['NET_ADMIN'],
    restartPolicy: 'no',
    dockerNetwork,
    hostGateway: input.hostGateway === true,
  };
}

/**
 * 将运行计划展开为 docker run 参数列表（不含 docker 可执行文件名）
 */
export function dockerRunArgs(plan: ContainerRunPlan): string[] {
  // -t 分配终端，避免 node 在管道上把启动地址整段缓冲，日志里读不到令牌行
  const args: string[] = [
    'run',
    '-d',
    '-t',
    '--name',
    plan.containerName,
    '--restart',
    plan.restartPolicy,
  ];
  for (const cap of plan.capAdd) {
    args.push('--cap-add', cap);
  }
  for (const [key, value] of Object.entries(plan.env)) {
    args.push('-e', `${key}=${value}`);
  }
  for (const mount of plan.mounts) {
    const ro = mount.readonly ? ',readonly' : '';
    args.push('--mount', `type=bind,source=${mount.hostPath},target=${mount.containerPath}${ro}`);
  }
  if (plan.publishPort !== false) {
    args.push('-p', `${plan.port.publishHost}:${plan.port.hostPort}:${plan.port.containerPort}`);
  }
  if (plan.hostGateway) {
    args.push('--add-host', CLOUD_HOME_HOST_GATEWAY_ARG);
  }
  if (plan.dockerNetwork) {
    args.push('--network', plan.dockerNetwork);
  }
  args.push(plan.image, 'sh', '-c', plan.entryCommand);
  return args;
}
