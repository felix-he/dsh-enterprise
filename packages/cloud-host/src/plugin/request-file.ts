/**
 * @file 云 home 插件动作一次性请求文件
 * @desc 只含 operation、目录条目名与随机 nonce；监督进程核对后删除，缺文件或过期则拒绝。
 * @author felix-he
 */
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isCatalogPluginEntryName } from './staged-tar.js';

export const CLOUD_PLUGIN_REQUEST_FILE = '.cloud-plugin-action.json';
export const CLOUD_PLUGIN_REQUEST_TTL_MS = 10 * 60 * 1000;

export type CloudPluginOperation = 'install' | 'remove';

export interface CloudPluginRequestPayload {
  operation: CloudPluginOperation;
  entryName: string;
  nonce: string;
  createdAt: string;
}

/** 解析并校验插件动作请求 JSON */
function parsePayload(raw: string): CloudPluginRequestPayload | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (data == null || typeof data !== 'object') return null;
  const o = data as Record<string, unknown>;
  if (o.operation !== 'install' && o.operation !== 'remove') return null;
  if (typeof o.entryName !== 'string' || !isCatalogPluginEntryName(o.entryName)) return null;
  if (typeof o.nonce !== 'string' || o.nonce.length < 16 || o.nonce.length > 128) return null;
  if (typeof o.createdAt !== 'string' || Number.isNaN(Date.parse(o.createdAt))) return null;
  return {
    operation: o.operation,
    entryName: o.entryName,
    nonce: o.nonce,
    createdAt: o.createdAt,
  };
}

/** 返回 home 下插件动作请求文件路径 */
export function cloudPluginRequestPath(homeHostPath: string): string {
  return join(homeHostPath, CLOUD_PLUGIN_REQUEST_FILE);
}

/**
 * 只读核对 nonce；不删文件。过期或解析失败返回 null。
 */
export function peekCloudPluginRequest(
  homeHostPath: string,
  nonce: string,
  nowMs: number = Date.now(),
): CloudPluginRequestPayload | null {
  const filePath = cloudPluginRequestPath(homeHostPath);
  let raw: string;
  try {
    raw = readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
  const payload = parsePayload(raw);
  if (!payload || payload.nonce !== nonce) return null;
  const age = nowMs - Date.parse(payload.createdAt);
  if (!Number.isFinite(age) || age < 0 || age > CLOUD_PLUGIN_REQUEST_TTL_MS) return null;
  return payload;
}

/**
 * 读取并消费一次性请求；nonce 不一致、过期或缺文件时返回 null。
 */
export function takeCloudPluginRequest(
  homeHostPath: string,
  nonce: string,
  nowMs: number = Date.now(),
): CloudPluginRequestPayload | null {
  const filePath = cloudPluginRequestPath(homeHostPath);
  let raw: string;
  try {
    raw = readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
  const payload = parsePayload(raw);
  if (!payload || payload.nonce !== nonce) return null;
  const age = nowMs - Date.parse(payload.createdAt);
  if (!Number.isFinite(age) || age < 0 || age > CLOUD_PLUGIN_REQUEST_TTL_MS) {
    try {
      unlinkSync(filePath);
    } catch {
      // 过期清理失败仍拒绝执行
    }
    return null;
  }
  try {
    unlinkSync(filePath);
  } catch {
    return null;
  }
  return payload;
}

/** 供云 home 进程写入请求文件（单测与文档契约导出） */
export function writeCloudPluginRequest(
  homeHostPath: string,
  payload: CloudPluginRequestPayload,
): void {
  writeFileSync(cloudPluginRequestPath(homeHostPath), JSON.stringify(payload), 'utf8');
}
