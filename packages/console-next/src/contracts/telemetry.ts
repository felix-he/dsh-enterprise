/**
 * @file 遥测接口契约
 * @desc 与 server GET /api/admin/telemetry/events 对齐：只有 limit（1–1000），无 offset 与筛选参数，
 *   按接收时间倒序返回最近 limit 条；severity 为 OTLP severityText 原值。
 * @author TraeCode
 */
import { api } from '@/api';

export interface TelemetryEvent {
  id: string;
  receivedAt: string;
  occurredAt: string | null;
  serviceName: string | null;
  serviceVersion: string | null;
  severity: string | null;
  body: string | null;
  attributes: Record<string, unknown> | null;
}

/** 列表口径固定为最近 200 条（研发标准 §7：仅 limit 接口一律 limit=200） */
export const TELEMETRY_LIMIT = 200;

export function listTelemetryEvents(signal?: AbortSignal) {
  return api<{ total: number; events: TelemetryEvent[] }>('/api/admin/telemetry/events', {
    query: { limit: TELEMETRY_LIMIT },
    signal,
  });
}
