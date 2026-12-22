/**
 * @file 控制面出站主机名字面量解析
 * @desc 监督进程在宿主机解析；解析失败时不纳入控制面例外，其余规则仍下发。
 * @author felix-he
 */
import { lookup } from 'node:dns/promises';

export type HostResolver = (hostLiteral: string) => Promise<string[]>;

/** 从 host:port 字面量拆出主机与端口 */
function splitHostPort(literal: string): { host: string; port: string | null } {
  const idx = literal.lastIndexOf(':');
  if (idx > 0 && literal.indexOf(':') === idx) {
    const host = literal.slice(0, idx);
    const port = literal.slice(idx + 1);
    if (/^\d+$/.test(port)) {
      return { host, port };
    }
  }
  return { host: literal, port: null };
}

/** 默认宿主机 DNS 解析（IPv4 与 IPv6） */
export async function defaultResolveHostLiteral(hostLiteral: string): Promise<string[]> {
  const { host } = splitHostPort(hostLiteral);
  try {
    const result = await lookup(host, { all: true, verbatim: true });
    const addrs = result.map((r) => r.address).filter((a) => a !== '' && a !== '0.0.0.0');
    return [...new Set(addrs)];
  } catch {
    return [];
  }
}

/** 批量解析主机字面量为 IP 列表 */
export async function resolveAllowLiterals(
  literals: string[],
  resolver: HostResolver,
): Promise<string[]> {
  const ips = new Set<string>();
  for (const literal of literals) {
    const got = await resolver(literal);
    for (const ip of got) ips.add(ip);
  }
  return [...ips];
}
