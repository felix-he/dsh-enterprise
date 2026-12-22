/**
 * @file 状态词映射
 * @desc 设计说明 §6.2：界面只出现中文状态词，不出现英文枚举；每个状态同时给出语义色调，
 *   Badge 变体与 StatusDot tone 共用同一组取值（ok / warn / danger / neutral）。
 *   知识库访问动作 list / read / search / asset 是接口筛选值也是排查时的检索词，原样展示；
 *   denied 是结果而非动作，展示为「被拒绝」。
 * @author TraeCode
 */
import type { ArtifactStatus } from '@/contracts/artifacts';
import type { DesktopPackageStatus } from '@/contracts/desktop';
import type { KbAuditAction } from '@/contracts/kb';

export type Tone = 'ok' | 'warn' | 'danger' | 'neutral';

/** 语义点底色（原型 .dot--ok / --warn / --danger，neutral 为默认灰点） */
export const TONE_DOT_CLASS: Record<Tone, string> = {
  ok: 'bg-ok',
  warn: 'bg-warn',
  danger: 'bg-danger',
  neutral: 'bg-muted-foreground',
};

export interface StatusWord {
  label: string;
  tone: Tone;
}

export const ARTIFACT_STATUS: Record<ArtifactStatus, StatusWord> = {
  registered: { label: '已登记', tone: 'ok' },
  withdrawn: { label: '已撤回', tone: 'danger' },
};

export const DESKTOP_STATUS: Record<DesktopPackageStatus, StatusWord> = {
  downloading: { label: '下载中', tone: 'warn' },
  pending: { label: '待发布', tone: 'warn' },
  published: { label: '已发布', tone: 'ok' },
  failed: { label: '失败', tone: 'danger' },
};

export type TelemetryLevel = 'info' | 'warn' | 'error';

export const TELEMETRY_LEVEL: Record<TelemetryLevel, StatusWord> = {
  info: { label: '信息', tone: 'neutral' },
  warn: { label: '警告', tone: 'warn' },
  error: { label: '错误', tone: 'danger' },
};

/** OTLP severityText 归一：ERROR / FATAL 系 → error，WARN 系 → warn，其余（含空）→ info */
export function telemetryLevel(severity: string | null | undefined): TelemetryLevel {
  const s = (severity ?? '').toUpperCase();
  if (s.startsWith('ERR') || s.startsWith('FATAL')) return 'error';
  if (s.startsWith('WARN')) return 'warn';
  return 'info';
}

export const PRESET_STATUS: Record<string, StatusWord> = {
  draft: { label: '草稿', tone: 'neutral' },
  published: { label: '已发布', tone: 'ok' },
  disabled: { label: '已禁用', tone: 'danger' },
};

export const EXTENSION_VERSION_STATUS: Record<'draft' | 'published' | 'unpublished', StatusWord> = {
  draft: { label: '草稿', tone: 'warn' },
  published: { label: '已上架', tone: 'ok' },
  unpublished: { label: '已下架', tone: 'danger' },
};

export const CREDENTIAL_STATUS: Record<'active' | 'expired' | 'revoked', StatusWord> = {
  active: { label: '有效', tone: 'ok' },
  expired: { label: '已过期', tone: 'danger' },
  revoked: { label: '已吊销', tone: 'danger' },
};

export const KB_AUDIT_ACTION: Record<KbAuditAction, StatusWord> = {
  list: { label: 'list', tone: 'neutral' },
  read: { label: 'read', tone: 'neutral' },
  search: { label: 'search', tone: 'neutral' },
  asset: { label: 'asset', tone: 'neutral' },
  denied: { label: '被拒绝', tone: 'danger' },
};
