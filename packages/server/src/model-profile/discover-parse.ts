/**
 * @file 模型列表响应解析
 * @desc 从常见 /models JSON 提取治理端模型页字段；远端未提供的项保持缺省，由表单默认补齐。
 * @author felix-he
 */
import type { InputType, ReasoningEffortLevel } from './types.js';

export interface DiscoveredModel {
  id: string;
  displayName?: string;
  contextWindow?: number;
  maxOutput?: number;
  inputTypes: InputType[];
  reasoningEfforts?: ReasoningEffortLevel[];
}

function asObject(value: unknown): Record<string, unknown> | null {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function pickString(row: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const v = row[key];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return undefined;
}

function pickPositiveInt(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return Math.floor(value);
  if (typeof value === 'string' && value.trim()) {
    const n = Number(value);
    if (Number.isFinite(n) && n > 0) return Math.floor(n);
  }
  return undefined;
}

function pickFieldInt(row: Record<string, unknown>, keys: string[]): number | undefined {
  for (const key of keys) {
    const v = pickPositiveInt(row[key]);
    if (v != null) return v;
  }
  return undefined;
}

function pickNestedInt(row: Record<string, unknown>, path: string[]): number | undefined {
  let cur: unknown = row;
  for (const key of path) {
    const obj = asObject(cur);
    if (!obj) return undefined;
    cur = obj[key];
  }
  return pickPositiveInt(cur);
}

const MODALITY_TO_INPUT: Record<string, InputType | undefined> = {
  text: 'text',
  image: 'image',
  vision: 'image',
};

function parseInputTypes(row: Record<string, unknown>): InputType[] {
  const found = new Set<InputType>();
  const modalities = asObject(row.modalities);
  const inputs = modalities?.input_modalities;
  if (Array.isArray(inputs)) {
    for (const item of inputs) {
      if (typeof item !== 'string') continue;
      const mapped = MODALITY_TO_INPUT[item.toLowerCase()];
      if (mapped) found.add(mapped);
    }
  }
  const caps = asObject(row.capabilities);
  if (caps?.vision === true || caps?.image === true) found.add('image');
  if (Array.isArray(row.supported_modality)) {
    for (const item of row.supported_modality) {
      if (typeof item === 'string' && MODALITY_TO_INPUT[item.toLowerCase()]) {
        found.add(MODALITY_TO_INPUT[item.toLowerCase()]!);
      }
    }
  }
  if (found.size === 0) found.add('text');
  return [...found];
}

function buildReasoningEfforts(levels: string[]): ReasoningEffortLevel[] | undefined {
  const normalized = [
    ...new Set(
      levels
        .map((l) => l.trim().toLowerCase())
        .filter((l) => l && l !== 'off' && l !== 'none' && l !== 'disabled'),
    ),
  ];
  if (normalized.length === 0) return undefined;
  const rows: ReasoningEffortLevel[] = [{ level: 'off', sendValue: '' }];
  for (const level of normalized) {
    const preset = ['low', 'medium', 'high', 'max'].includes(level);
    rows.push({
      level,
      sendValue: preset ? level : level,
    });
  }
  return rows;
}

function parseReasoningEfforts(row: Record<string, unknown>): ReasoningEffortLevel[] | undefined {
  const effort = asObject(row.effort);
  if (effort && Array.isArray(effort.supported_levels)) {
    const levels = effort.supported_levels.filter((l): l is string => typeof l === 'string');
    const built = buildReasoningEfforts(levels);
    if (built) return built;
  }
  const features = asObject(row.features);
  const thinking = asObject(features?.thinking);
  if (thinking?.enabled === true || thinking?.status === 'enabled') {
    const levels =
      Array.isArray(thinking.supported_levels) && thinking.supported_levels.length > 0
        ? thinking.supported_levels.filter((l): l is string => typeof l === 'string')
        : ['low', 'medium', 'high', 'max'];
    return buildReasoningEfforts(levels);
  }
  if (row.reasoning === true || row.supports_reasoning === true) {
    return buildReasoningEfforts(['low', 'medium', 'high', 'max']);
  }
  const reasoning = asObject(row.reasoning);
  if (reasoning && Array.isArray(reasoning.efforts)) {
    const levels = reasoning.efforts.filter((l): l is string => typeof l === 'string');
    return buildReasoningEfforts(levels);
  }
  return undefined;
}

function modelIdFromItem(item: unknown): string | null {
  const row = asObject(item);
  if (!row) return null;
  const id = pickString(row, ['id', 'model', 'name', 'model_id', 'modelId']);
  return id ?? null;
}

function parseModelItem(item: unknown): DiscoveredModel | null {
  const row = asObject(item);
  if (!row) return null;
  const id = modelIdFromItem(row);
  if (!id) return null;

  const displayName = pickString(row, ['display_name', 'displayName', 'name', 'title']);
  const contextWindow =
    pickFieldInt(row, ['context_window', 'contextWindow', 'context_length']) ??
    pickNestedInt(row, ['token_limits', 'context_window']) ??
    pickNestedInt(row, ['token_limits', 'max_input_token_length']);

  const maxOutput =
    pickFieldInt(row, ['max_output_tokens', 'max_output', 'maxOutput', 'max_tokens']) ??
    pickNestedInt(row, ['token_limits', 'max_output_token_length']) ??
    pickNestedInt(row, ['token_limits', 'max_completion_tokens']);

  const inputTypes = parseInputTypes(row);
  const reasoningEfforts = parseReasoningEfforts(row);

  const model: DiscoveredModel = { id, inputTypes };
  if (displayName && displayName !== id) model.displayName = displayName;
  if (contextWindow != null) model.contextWindow = contextWindow;
  if (maxOutput != null) model.maxOutput = maxOutput;
  if (reasoningEfforts) model.reasoningEfforts = reasoningEfforts;
  return model;
}

/** 解析 OpenAI / Anthropic / 方舟等常见列表 JSON */
export function parseModelList(body: unknown): DiscoveredModel[] | null {
  if (body == null) return null;
  const models: DiscoveredModel[] = [];
  const root = asObject(body);

  if (root && Array.isArray(root.data)) {
    for (const item of root.data) {
      const row = parseModelItem(item);
      if (row) models.push(row);
    }
  } else if (root && Array.isArray(root.models)) {
    for (const item of root.models) {
      const row = parseModelItem(item);
      if (row) models.push(row);
    }
  } else if (
    root?.models != null &&
    typeof root.models === 'object' &&
    !Array.isArray(root.models)
  ) {
    for (const [key, value] of Object.entries(root.models)) {
      if (!key.trim()) continue;
      const merged = asObject(value)
        ? { ...value, id: pickString(value as Record<string, unknown>, ['id']) ?? key }
        : { id: key };
      const row = parseModelItem(merged);
      if (row) models.push(row);
    }
  } else if (Array.isArray(body)) {
    for (const item of body) {
      const row = parseModelItem(item);
      if (row) models.push(row);
    }
  }

  if (models.length === 0) return null;
  const byId = new Map<string, DiscoveredModel>();
  for (const row of models) byId.set(row.id, row);
  return [...byId.values()];
}

/** 兼容旧测与仅 id 场景 */
export function parseModelListIds(body: unknown): string[] | null {
  const list = parseModelList(body);
  if (!list) return null;
  return list.map((m) => m.id);
}
