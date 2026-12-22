import { describe, expect, it } from 'vitest';
import { renderPatchEntry } from '../../src/patch/trim-patch-render.js';

describe('renderPatchEntry', () => {
  it('config 字符串含冒号时用双引号写出', () => {
    const yaml = renderPatchEntry({
      id: 'desktop-product-telemetry',
      action: 'config',
      config: {
        endpoint: 'https://example.com:8443/api',
        note: 'a:b',
        serviceVersion: '!!js process.env.DSH_CLIENT_VERSION',
      },
    });
    expect(yaml).toContain('endpoint: https://example.com:8443/api');
    expect(yaml).toContain('serviceVersion: !!js process.env.DSH_CLIENT_VERSION');
    expect(yaml).toContain('note: "a:b"');
    expect(yaml).not.toContain('DSH-ENTERPRISE BLOCK');
  });
});
