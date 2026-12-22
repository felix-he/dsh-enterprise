/**
 * @file 从 patch 块体反解 trim 条目（v1 快照升级、治理 legacy 回退）
 * @author felix-he
 */
import type { TrimPatch } from '../artifact/builder.js';

export interface ParsedTrimEntry {
  id: string;
  action: 'disable' | 'config';
  config?: Record<string, string | number | boolean | null>;
}

const parseScalar = (v: string): string | number | boolean | null => {
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (v === 'null') return null;
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  return v;
};

/**
 * 解析 `applyStructuralTrim` 写出的块体/扁平 trim 条目文本
 * @param blockBody 条目 YAML 行拼接
 */
export function parseTrimBlockEntries(blockBody: string): ParsedTrimEntry[] {
  const entries: ParsedTrimEntry[] = [];
  let current: ParsedTrimEntry | null = null;
  let inConfig = false;
  for (const rawLine of blockBody.split('\n')) {
    const line = rawLine.replace(/\r$/, '');
    if (line.trim() === '') continue;
    const itemM = /^- id: (.+)$/.exec(line);
    if (itemM) {
      current = { id: itemM[1]!.trim(), action: 'config', config: {} };
      entries.push(current);
      inConfig = false;
      continue;
    }
    if (!current) continue;
    if (/^ {2}disabled: true$/.test(line)) {
      current.action = 'disable';
      delete current.config;
      inConfig = false;
      continue;
    }
    if (/^ {2}config:$/.test(line)) {
      current.action = 'config';
      current.config = {};
      inConfig = true;
      continue;
    }
    const cfgM = /^ {4}([^:]+): (.*)$/.exec(line);
    if (cfgM && inConfig && current.config) {
      current.config[cfgM[1]!.trim()] = parseScalar(cfgM[2]!.trim());
    }
  }
  return entries;
}

export const parsedTrimEntriesToProfilePatches = (entries: ParsedTrimEntry[]): TrimPatch[] =>
  entries.map((e) =>
    e.action === 'disable'
      ? { id: e.id, action: 'disable' }
      : { id: e.id, action: 'config', config: { ...(e.config ?? {}) } },
  );
