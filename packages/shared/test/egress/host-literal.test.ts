import { describe, expect, it } from 'vitest';
import {
  egressHostLiteralFromUrl,
  isValidEgressHostLiteral,
  validateEgressHostLiterals,
} from '../../src/egress/host-literal.js';

describe('egress host literal', () => {
  it('接受主机名与主机名:端口，拒绝通配、0.0.0.0 与 URL 形态', () => {
    expect(isValidEgressHostLiteral('api.example.com')).toBe(true);
    expect(isValidEgressHostLiteral('api.example.com:443')).toBe(true);
    expect(isValidEgressHostLiteral('*')).toBe(false);
    expect(isValidEgressHostLiteral('0.0.0.0')).toBe(false);
    expect(isValidEgressHostLiteral('https://evil/x')).toBe(false);
    expect(isValidEgressHostLiteral('api.example.com:1:2')).toBe(false);
  });

  it('非法列表整组拒绝', () => {
    expect(validateEgressHostLiterals(['good.host', '*'])).toBeNull();
    expect(validateEgressHostLiterals(['a.example.com'])).toEqual(['a.example.com']);
  });

  it('从 baseURL 解析主机字面量', () => {
    expect(egressHostLiteralFromUrl('https://api.openai.com/v1')).toBe('api.openai.com');
    expect(egressHostLiteralFromUrl('https://api.openai.com')).toBe('api.openai.com');
    expect(egressHostLiteralFromUrl('https://gw.example.com:8443')).toBe('gw.example.com:8443');
  });
});
