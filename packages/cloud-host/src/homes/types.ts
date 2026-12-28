/**
 * @file 云 home 监督域类型
 * @desc 状态字面量仅限 running、stopped、start-failed；治理响应不含渠道 token 与会话正文。
 * @author felix-he
 */

/** 云 home 进程可见状态 */
export type CloudHomeStatus = 'running' | 'stopped' | 'start-failed';

/** 拉起失败时持久化的稳定原因码（不含 Docker 原文） */
export type CloudHomeStartFailure =
  | 'no_approval'
  | 'cli_missing'
  | 'version_mismatch'
  | 'materialize_failed'
  | 'image_missing'
  | 'egress_failed'
  | 'run_failed'
  | 'boot_failed';

/** 监督进程持久化的一条云 home 登记 */
export interface CloudHomeRecord {
  username: string;
  port: number;
  homeHostPath: string;
  containerId: string | null;
  status: CloudHomeStatus;
  /** true 表示已停用，意外退出不再拉起 */
  deactivated: boolean;
  /** 进程在跑时等于已批准的 desktopVersion；否则为 null */
  runningVersion: string | null;
  provisionedAt: string;
  updatedAt: string;
  /** 手动物化后等待空闲再重启；可与待运行时升级在同一次空闲重启里清掉 */
  pendingMaterializeRestart?: boolean;
  /** 已批准运行时变更后，等空闲再停容器并按新版本拉起 */
  pendingRuntimeUpgrade?: boolean;
  /** status 为 start-failed 时上次拉起原因；running 时应为空 */
  startFailure?: CloudHomeStartFailure | null;
}

/** 治理可读的云 home 视图 */
export interface CloudHomeView {
  username: string;
  port: number;
  status: CloudHomeStatus;
  /** 容器在跑且日志中可读官方 Web 启动令牌时为 true */
  entryReady: boolean;
  runningVersion: string | null;
  provisionedAt: string;
  updatedAt: string;
  startFailure?: CloudHomeStartFailure | null;
}

/** 监督进程侧已批准官方运行时 */
export interface ApprovedRuntimeView {
  desktopVersion: string | null;
}

/** 开通 API 响应，与治理视图相同 */
export type CloudHomeProvisionResult = CloudHomeView;

/** 已装 web 插件的一条只读视图 */
export interface CloudHomeInstalledPlugin {
  name: string;
  version: string | null;
}

/** 治理可读的已装插件列表 */
export interface CloudHomeInstalledPluginsView {
  plugins: CloudHomeInstalledPlugin[];
}
