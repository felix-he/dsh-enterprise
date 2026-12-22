/**
 * @file 云 home 用户名路径与容器名校验
 * @desc 含分隔符或为 . / .. 的用户名拒绝开通；容器名用 sha256 前缀，不把原文塞进 Docker --name。
 * @author felix-he
 */
import { createHash } from 'node:crypto';

/** 判定用户名是否允许开通云 home */
export function isProvisionableUsername(username: string): boolean {
  if (username === '.' || username === '..') return false;
  if (username.includes('/') || username.includes('\\')) return false;
  return true;
}

/**
 * 不可开通时抛出 invalid_username
 */
export function assertProvisionableUsername(username: string): void {
  if (!isProvisionableUsername(username)) {
    throw new Error('invalid_username');
  }
}

/** 由用户名生成稳定的 Docker 容器名 */
export function cloudContainerName(username: string): string {
  const digest = createHash('sha256').update(username, 'utf8').digest('hex').slice(0, 16);
  return `dsh-cloud-${digest}`;
}
