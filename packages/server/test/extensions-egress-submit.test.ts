import { describe, expect, it } from 'vitest';
import { validateEgressHostLiterals } from '@dsh-enterprise/shared';

/**
 * 提交路由在 multipart 解析后调用 validateEgressHostLiterals；
 * 此处覆盖非法主机整单拒绝的契约，避免依赖完整 HTTP 栈。
 */
describe('extension submit egressHosts', () => {
  it('非法主机（*、0.0.0.0）被拒绝', () => {
    expect(validateEgressHostLiterals(['*'])).toBeNull();
    expect(validateEgressHostLiterals(['0.0.0.0'])).toBeNull();
    expect(validateEgressHostLiterals(['im.example.com'])).toEqual(['im.example.com']);
  });
});
