/**
 * @file 单 home 出站策略编排
 * @desc 解析控制面地址并经引擎 exec 下发私网拒绝与公网放行脚本；解析不到仍下发，失败则本次策略不算生效。未入编排网络且控制面是回环时，改为在容器内解析 host.docker.internal。
 * @author felix-he
 */
import type { ContainerEngine } from '../container/engine.js';
import type { CloudHomeRecord } from '../homes/types.js';
import {
  CLOUD_HOME_HOST_GATEWAY_HOST,
  containerLoopbackServerUrl,
} from '../container/host-gateway.js';
import { controlPlaneEgressHost } from './control-plane-host.js';
import { buildLinuxEgressFirewallCommand } from './firewall-command.js';
import {
  defaultResolveHostLiteral,
  resolveAllowLiterals,
  type HostResolver,
} from './resolve-hosts.js';

export interface EgressCoordinatorDeps {
  engine: ContainerEngine;
  controlPlaneUrl: string;
  /** 非空表示云 home 与控制面在同一 Docker 网络，出站仍按控制面原地址解析 */
  dockerNetwork?: string | null;
  resolveHostLiteral?: HostResolver;
}

export class ContainerEgressCoordinator {
  private readonly resolveHost: HostResolver;

  /** 绑定引擎与控制面 URL */
  constructor(private readonly deps: EgressCoordinatorDeps) {
    this.resolveHost = deps.resolveHostLiteral ?? defaultResolveHostLiteral;
  }

  /** 解析并下发该 home 容器的出站防火墙规则 */
  async applyForRecord(record: CloudHomeRecord): Promise<void> {
    if (!record.containerId) return;
    const running = await this.deps.engine.isRunning(record.containerId);
    if (!running) return;
    const loopbackForContainer = containerLoopbackServerUrl(
      this.deps.controlPlaneUrl,
      this.deps.dockerNetwork,
    );
    const host = loopbackForContainer ? null : controlPlaneEgressHost(this.deps.controlPlaneUrl);
    const literals = host ? [host] : [];
    const addresses = await resolveAllowLiterals(literals, this.resolveHost);
    const resolveInContainer = loopbackForContainer ? [CLOUD_HOME_HOST_GATEWAY_HOST] : [];
    const command = buildLinuxEgressFirewallCommand(addresses, resolveInContainer);
    const result = await this.deps.engine.exec(record.containerId, command);
    if (result.code !== 0) {
      throw new Error('egress_apply_failed');
    }
  }
}
