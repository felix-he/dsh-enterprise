/**
 * @file 云 home 端口分配
 * @desc 按登记顺序从基准端口递增，保证已开通账号端口互不相同且稳定复用。
 * @author felix-he
 */
import type { CloudHomeRecord } from './types.js';

/**
 * 为新建账号挑选端口：已占用端口集合之外取最小可用序号
 */
export function allocatePort(homes: CloudHomeRecord[], basePort: number): number {
  const used = new Set(homes.map((h) => h.port));
  let port = basePort;
  while (used.has(port)) port += 1;
  return port;
}
