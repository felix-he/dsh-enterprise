import { describe, expect, it } from 'vitest';
import { buildLinuxEgressFirewallCommand } from '../../src/egress/firewall-command.js';

describe('buildLinuxEgressFirewallCommand', () => {
  it('出站默认拒绝，入站不按 DROP 收紧；私网 DROP 与最终 ACCEPT；控制面在私网 DROP 之前', () => {
    const cmd = buildLinuxEgressFirewallCommand(['198.51.100.40', '10.0.0.5']);
    expect(cmd).toContain('iptables');
    expect(cmd).toContain('ip6tables');
    expect(cmd).not.toContain('netsh');
    expect(cmd).toContain('-P OUTPUT DROP');
    expect(cmd).toContain('-P INPUT ACCEPT');
    expect(cmd).not.toContain('-P INPUT DROP');
    expect(cmd).not.toContain('DSH-ALLOW-');
    expect(cmd).toContain('DSH Cloud Home Egress');
    expect(cmd).toContain('iptables -F OUTPUT');
    expect(cmd).toContain('ip6tables -F OUTPUT');
    expect(cmd).toContain('-d 10.0.0.0/8 -j DROP');
    expect(cmd).toContain('-d 192.168.0.0/16 -j DROP');
    expect(cmd).toContain('-d fc00::/7 -j DROP');
    expect(cmd).toContain('iptables -A OUTPUT -j ACCEPT');
    expect(cmd).toContain('ip6tables -A OUTPUT -j ACCEPT');
    const cpRule = cmd.indexOf('-d 198.51.100.40 -j ACCEPT');
    const privDrop = cmd.indexOf('-d 10.0.0.0/8 -j DROP');
    expect(cpRule).toBeGreaterThan(-1);
    expect(privDrop).toBeGreaterThan(cpRule);
    expect(cmd).toContain('-d 10.0.0.5 -j ACCEPT');
  });

  it('for 循环用换行拼接，不出现 do;', () => {
    const cmd = buildLinuxEgressFirewallCommand([]);
    expect(cmd).not.toMatch(/do;/);
    expect(cmd).toMatch(/do\n/);
    expect(cmd).toMatch(/\ndone\n/);
    expect(cmd).toContain('--dport 53');
    expect(cmd).toMatch(/tcp.*--dport 53/);
    expect(cmd).not.toContain('getent hosts');
  });

  it('容器内解析的主机放行写在私网 DROP 之前，非法主机名不拼进脚本', () => {
    const cmd = buildLinuxEgressFirewallCommand(
      ['198.51.100.40'],
      ['host.docker.internal', 'bad host', 'a;rm'],
    );
    const getent = cmd.indexOf("getent ahosts 'host.docker.internal'");
    const privDrop = cmd.indexOf('-d 192.168.0.0/16 -j DROP');
    const cpRule = cmd.indexOf('-d 198.51.100.40 -j ACCEPT');
    expect(getent).toBeGreaterThan(-1);
    expect(cpRule).toBeGreaterThan(-1);
    expect(getent).toBeGreaterThan(cpRule);
    expect(privDrop).toBeGreaterThan(getent);
    expect(cmd).toContain('|| true');
    expect(cmd).not.toContain('bad host');
    expect(cmd).not.toContain('a;rm');
    expect(cmd).not.toMatch(/do;/);
  });
});
