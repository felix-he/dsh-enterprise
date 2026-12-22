/**
 * @file 控制面 URL 出站主机字面量
 * @desc 与监督进程已有 controlPlaneUrl 一致；解析不到返回 null。
 * @author felix-he
 */
import { egressHostLiteralFromUrl } from '@dsh-enterprise/shared';

/** 从控制面 URL 推导出站允许的主机字面量 */
export function controlPlaneEgressHost(controlPlaneUrl: string): string | null {
  return egressHostLiteralFromUrl(controlPlaneUrl);
}
