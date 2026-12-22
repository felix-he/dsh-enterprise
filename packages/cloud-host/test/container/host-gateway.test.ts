import { describe, expect, it } from 'vitest';
import { containerLoopbackServerUrl } from '../../src/container/host-gateway.js';

describe('containerLoopbackServerUrl', () => {
  it('未入编排网络时把回环地址改成 host.docker.internal 的同一协议与端口', () => {
    expect(containerLoopbackServerUrl('http://127.0.0.1:3000', null)).toBe(
      'http://host.docker.internal:3000',
    );
    expect(containerLoopbackServerUrl('http://localhost:3000', undefined)).toBe(
      'http://host.docker.internal:3000',
    );
    expect(containerLoopbackServerUrl('https://127.0.0.1:8443', '')).toBe(
      'https://host.docker.internal:8443',
    );
    expect(containerLoopbackServerUrl('http://[::1]:3000', null)).toBe(
      'http://host.docker.internal:3000',
    );
  });

  it('编排网络或非回环地址保持原样，返回 null', () => {
    expect(containerLoopbackServerUrl('http://127.0.0.1:3000', 'dsh-enterprise_default')).toBe(
      null,
    );
    expect(containerLoopbackServerUrl('http://server:3000', null)).toBe(null);
    expect(containerLoopbackServerUrl('http://192.168.10.89:3000', null)).toBe(null);
  });
});
