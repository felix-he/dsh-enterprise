// scrypt 密码哈希单元测试
import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from '../../src/auth/password.js';

describe('password (scrypt)', () => {
  it('hash/verify 往返', () => {
    const stored = hashPassword('s3cret-PASS');
    expect(stored.startsWith('scrypt$')).toBe(true);
    expect(verifyPassword('s3cret-PASS', stored)).toBe(true);
  });

  it('错误密码拒绝', () => {
    const stored = hashPassword('s3cret-PASS');
    expect(verifyPassword('wrong', stored)).toBe(false);
  });

  it('盐随机：两次哈希不同', () => {
    expect(hashPassword('same')).not.toBe(hashPassword('same'));
  });

  it('损坏格式拒绝', () => {
    expect(verifyPassword('x', '')).toBe(false);
    expect(verifyPassword('x', 'bcrypt$whatever')).toBe(false);
    expect(verifyPassword('x', 'scrypt$1$2$3$4')).toBe(false);
  });
});
