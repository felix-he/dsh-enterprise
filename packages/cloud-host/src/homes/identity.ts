/**
 * @file 云 home 非机密身份落盘
 * @desc 开通时写入账号名，供容器内市场工具读取；不进凭据文件与环境变量。
 * @author felix-he
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const CLOUD_HOME_IDENTITY_FILE = '.cloud-home-identity.json';

/** 在 home 根目录写入仅含账号名的身份文件 */
export function writeCloudHomeIdentity(homeHostPath: string, username: string): void {
  writeFileSync(join(homeHostPath, CLOUD_HOME_IDENTITY_FILE), JSON.stringify({ username }), 'utf8');
}

/** 从身份文件读取账号名，不可读时返回 null */
export function readCloudHomeUsername(homeHostPath: string): string | null {
  try {
    const raw = readFileSync(join(homeHostPath, CLOUD_HOME_IDENTITY_FILE), 'utf8');
    const data = JSON.parse(raw) as { username?: unknown };
    if (typeof data.username !== 'string') return null;
    const trimmed = data.username.trim();
    return trimmed === '' ? null : trimmed;
  } catch {
    return null;
  }
}
