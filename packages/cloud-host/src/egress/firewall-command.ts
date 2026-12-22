/**
 * @file Linux 容器出站防火墙脚本
 * @desc 入站保持允许以便浏览器连已发布端口；出站默认拒绝私网与特殊地址后放行其余公网；例外为控制面地址与 resolv.conf 解析器。
 * @author felix-he
 */
const RULE_GROUP = 'DSH Cloud Home Egress';

const IPV4_PRIVATE_DROP = [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/4',
  '240.0.0.0/4',
] as const;

const IPV6_PRIVATE_DROP = [
  'fc00::/7',
  'fe80::/10',
  'ff00::/8',
  '::1/128',
  '2001:db8::/32',
] as const;

function isIpv6Literal(address: string): boolean {
  return address.includes(':');
}

const IN_CONTAINER_HOST_RE = /^[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/;

/**
 * 在容器内解析主机名并放行得到的地址。解析失败不中断脚本，该主机不加例外。
 * 用 getent ahosts：与 Node getaddrinfo 同一地址族。getent hosts 只回一条，会漏掉实际拨出的地址。
 * 主机名仅允许字母数字、点、连字符，避免拼进 sh。
 */
function inContainerHostAcceptLoop(hosts: readonly string[]): string[] {
  const lines: string[] = [];
  for (const host of hosts) {
    if (!IN_CONTAINER_HOST_RE.test(host)) continue;
    lines.push(
      `ips=$(getent ahosts '${host}' 2>/dev/null | awk '{print $1}' | sort -u || true)`,
      'for ip in $ips; do',
      '  case "$ip" in',
      '  "" )',
      '    ;;',
      '  *:*)',
      '    ip6tables -A OUTPUT -d "$ip" -j ACCEPT',
      '    ;;',
      '  *)',
      '    iptables -A OUTPUT -d "$ip" -j ACCEPT',
      '    ;;',
      '  esac',
      'done',
    );
  }
  return lines;
}

/**
 * 生成在容器内经 sh -c 执行的 iptables/ip6tables 规则脚本（多行换行，避免 for/do 被分号拼成非法 sh）。
 * resolveInContainerHosts 在容器内用 getent 解析，放行规则位于私网 DROP 之前。
 */
export function buildLinuxEgressFirewallCommand(
  controlPlaneAddresses: string[],
  resolveInContainerHosts: readonly string[] = [],
): string {
  const addrs = controlPlaneAddresses.filter((ip) => ip !== '' && ip !== '0.0.0.0');
  const ipv4Cp = addrs.filter((a) => !isIpv6Literal(a));
  const ipv6Cp = addrs.filter((a) => isIpv6Literal(a));

  const ipv4CpRules = ipv4Cp.map((ip) => `iptables -A OUTPUT -d ${ip} -j ACCEPT`);
  const ipv6CpRules = ipv6Cp.map((ip) => `ip6tables -A OUTPUT -d ${ip} -j ACCEPT`);

  const ipv4PrivateDrop = IPV4_PRIVATE_DROP.map((cidr) => `iptables -A OUTPUT -d ${cidr} -j DROP`);
  const ipv6PrivateDrop = IPV6_PRIVATE_DROP.map((cidr) => `ip6tables -A OUTPUT -d ${cidr} -j DROP`);

  const dnsResolverLoop = [
    "for ns in $(awk '/^nameserver / {print $2}' /etc/resolv.conf); do",
    '  case "$ns" in',
    '  *:*)',
    '    ip6tables -A OUTPUT -p udp -d "$ns" --dport 53 -j ACCEPT',
    '    ip6tables -A OUTPUT -p tcp -d "$ns" --dport 53 -j ACCEPT',
    '    ;;',
    '  *)',
    '    iptables -A OUTPUT -p udp -d "$ns" --dport 53 -j ACCEPT',
    '    iptables -A OUTPUT -p tcp -d "$ns" --dport 53 -j ACCEPT',
    '    ;;',
    '  esac',
    'done',
  ];

  return [
    `# ${RULE_GROUP}`,
    'set -e',
    'iptables -F OUTPUT',
    'ip6tables -F OUTPUT',
    'iptables -P INPUT ACCEPT',
    'iptables -P FORWARD ACCEPT',
    'iptables -P OUTPUT DROP',
    'ip6tables -P INPUT ACCEPT',
    'ip6tables -P FORWARD ACCEPT',
    'ip6tables -P OUTPUT DROP',
    'iptables -A OUTPUT -o lo -j ACCEPT',
    'ip6tables -A OUTPUT -o lo -j ACCEPT',
    'iptables -A OUTPUT -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT',
    'ip6tables -A OUTPUT -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT',
    ...dnsResolverLoop,
    ...ipv4CpRules,
    ...ipv6CpRules,
    ...inContainerHostAcceptLoop(resolveInContainerHosts),
    ...ipv4PrivateDrop,
    'iptables -A OUTPUT -j ACCEPT',
    ...ipv6PrivateDrop,
    'ip6tables -A OUTPUT -j ACCEPT',
  ].join('\n');
}
