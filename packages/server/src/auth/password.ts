/**
 * @file 密码哈希
 * @desc scrypt 密码哈希（零依赖，node:crypto；存储格式 scrypt$N$r$p$salt_b64$hash_b64）。
 * @author felix-he
 */
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const N = 16384;
const R = 8;
const P = 1;
const KEYLEN = 32;

/**
 * 生成 scrypt 密码哈希（随机盐内嵌，格式见文件头）
 * @param password 明文密码
 * @returns scrypt$… 存储格式哈希串
 */
export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, KEYLEN, { N, r: R, p: P });
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

/**
 * 校验密码是否匹配存储的 scrypt 哈希（恒时比较；存储格式非法直接 false）
 * @param password 明文密码
 * @param stored 存储的 scrypt$… 哈希串
 * @returns 匹配返回 true
 */
export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, n, r, p, saltB64, hashB64] = stored.split('$');
  if (scheme !== 'scrypt' || !n || !r || !p || !saltB64 || !hashB64) return false;
  const salt = Buffer.from(saltB64, 'base64');
  const expected = Buffer.from(hashB64, 'base64');
  const actual = scryptSync(password, salt, expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
  });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
