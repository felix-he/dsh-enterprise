/**
 * @file 遥测展示推导
 * @desc 遥测页与总览遥测摘要共用的纯函数。客户端上报为 OTLP 产品使用事件（dsh-client-product-analytics），
 *   每条 attributes 同时携带运行环境（os_* / cpu_* / memory_* / app_*，同一终端每条相同）与事件属性；
 *   展示口径：事件码 = body；版本 = app_version 回退 serviceVersion；会话 = session_id；
 *   摘要只拼事件属性（key=value），运行环境留给详情。上报不含设备标识（能力键 telemetryDevice），
 *   不推导设备维度。统计口径只覆盖已拉取的最近 200 条
 * @author TraeCode
 */
import type { TelemetryEvent } from '@/contracts/telemetry';
import { telemetryLevel, type TelemetryLevel } from '@/lib/status';

export type AttributeEntry = [key: string, value: string];

export interface TelemetryView {
  id: string;
  level: TelemetryLevel;
  code: string;
  version: string | null;
  sessionId: string | null;
  /** 事件属性 key=value 以空格拼接；无事件属性为空串 */
  summary: string;
  /** 事件发生时间，缺省回退接收时间 */
  at: string;
}

const ENV_PREFIXES = ['os_', 'cpu_', 'memory_', 'app_'];
const SESSION_KEY = 'session_id';

function attrText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/** 拆分属性：运行环境（终端固有）与事件属性（本次事件）；会话标识两者都不含 */
export function splitAttributes(attributes: TelemetryEvent['attributes']): {
  event: AttributeEntry[];
  env: AttributeEntry[];
} {
  const event: AttributeEntry[] = [];
  const env: AttributeEntry[] = [];
  for (const [key, value] of Object.entries(attributes ?? {})) {
    if (key === SESSION_KEY) continue;
    const entry: AttributeEntry = [key, attrText(value)];
    if (ENV_PREFIXES.some((prefix) => key.startsWith(prefix))) env.push(entry);
    else event.push(entry);
  }
  return { event, env };
}

export function telemetryView(event: TelemetryEvent): TelemetryView {
  const attrs = event.attributes ?? {};
  return {
    id: event.id,
    level: telemetryLevel(event.severity),
    code: event.body || '—',
    version: attrText(attrs.app_version) || event.serviceVersion || null,
    sessionId: attrText(attrs[SESSION_KEY]) || null,
    summary: splitAttributes(event.attributes)
      .event.map(([key, value]) => `${key}=${value}`)
      .join(' '),
    at: event.occurredAt ?? event.receivedAt,
  };
}

export interface CountEntry {
  label: string;
  count: number;
  /** 该分组内最高级别 */
  level: TelemetryLevel;
}

export interface TelemetrySummary {
  total: number;
  levels: Record<TelemetryLevel, number>;
  byVersion: CountEntry[];
  byEvent: CountEntry[];
  /** 已知版本数（不含「未知版本」分组） */
  versions: number;
  /** 时间跨度（最早 / 最晚事件时间）；无事件为 null */
  span: { from: string; to: string } | null;
}

/** 版本缺失时的分组标签 */
export const UNKNOWN_VERSION = '未知版本';

const LEVEL_RANK: Record<TelemetryLevel, number> = { info: 0, warn: 1, error: 2 };

function groupBy(views: TelemetryView[], key: (v: TelemetryView) => string): CountEntry[] {
  const map = new Map<string, CountEntry>();
  for (const v of views) {
    const label = key(v);
    const entry = map.get(label) ?? { label, count: 0, level: 'info' as TelemetryLevel };
    entry.count += 1;
    if (LEVEL_RANK[v.level] > LEVEL_RANK[entry.level]) entry.level = v.level;
    map.set(label, entry);
  }
  return [...map.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

export function summarizeTelemetry(views: TelemetryView[]): TelemetrySummary {
  const levels: Record<TelemetryLevel, number> = { info: 0, warn: 0, error: 0 };
  let from: string | null = null;
  let to: string | null = null;
  for (const v of views) {
    levels[v.level] += 1;
    if (from === null || Date.parse(v.at) < Date.parse(from)) from = v.at;
    if (to === null || Date.parse(v.at) > Date.parse(to)) to = v.at;
  }
  const byVersion = groupBy(views, (v) => v.version ?? UNKNOWN_VERSION);
  return {
    total: views.length,
    levels,
    byVersion,
    byEvent: groupBy(views, (v) => v.code),
    versions: byVersion.filter((entry) => entry.label !== UNKNOWN_VERSION).length,
    span: from !== null && to !== null ? { from, to } : null,
  };
}
