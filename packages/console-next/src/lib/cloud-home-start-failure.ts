/**
 * @file 云 home 拉起失败文案
 * @desc 与监督进程 startFailure 稳定码一一对应。
 * @author TraeCode
 */
import type { CloudHomeStartFailure } from '@/contracts/cloud-homes';

export const CLOUD_HOME_START_FAILURE: Record<CloudHomeStartFailure, string> = {
  no_approval: '未批准',
  cli_missing: '运行时未装好',
  version_mismatch: '版本不符',
  materialize_failed: '配置同步失败',
  image_missing: '镜像不存在',
  egress_failed: '出站策略失败',
  run_failed: '容器启动失败',
  boot_failed: '进程启动失败',
};

/** 将 startFailure 码转为列表与确认框用短句 */
export function cloudHomeStartFailureMessage(code: CloudHomeStartFailure | string): string {
  return CLOUD_HOME_START_FAILURE[code as CloudHomeStartFailure] ?? '容器启动失败';
}
