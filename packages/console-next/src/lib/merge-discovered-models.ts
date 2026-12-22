/**
 * @file 探测结果并入模型表单
 * @desc 勾选模型写入对话框 models；已存在 id 补全空缺字段；新行带上下文、输出、输入类型与推理等级。
 * @author felix-he
 */
import type { DiscoveredModelPayload } from './discovered-model';
import {
  defaultModelRow,
  defaultReasoningEfforts,
  type ModelProviderFormRow,
} from './model-provider-form';

function reasoningRowsFromPayload(
  efforts: DiscoveredModelPayload['reasoningEfforts'],
): ModelProviderFormRow['reasoningEfforts'] {
  if (!efforts?.length) return defaultReasoningEfforts();
  return efforts.map((r) => ({
    level: r.level,
    sendValue: r.sendValue ?? (r.level === 'off' ? '' : r.level),
  }));
}

function reasoningEnabledFromPayload(efforts: DiscoveredModelPayload['reasoningEfforts']): boolean {
  return !!efforts?.some((r) => r.level.trim() && r.level !== 'off');
}

export function discoveredModelToFormRow(payload: DiscoveredModelPayload): ModelProviderFormRow {
  const row = defaultModelRow();
  row.id = payload.id;
  row.displayName = payload.displayName?.trim() || payload.id;
  if (payload.contextWindow != null) row.contextWindow = String(payload.contextWindow);
  if (payload.maxOutput != null) row.maxOutput = String(payload.maxOutput);
  if (payload.inputTypes.length > 0) {
    row.inputText = payload.inputTypes.includes('text');
    row.inputImage = payload.inputTypes.includes('image');
  }
  if (reasoningEnabledFromPayload(payload.reasoningEfforts)) {
    row.reasoningEnabled = true;
    row.reasoningEfforts = reasoningRowsFromPayload(payload.reasoningEfforts);
  }
  return row;
}

function isPlaceholderRow(row: ModelProviderFormRow): boolean {
  return row.id.trim() === '';
}

function enrichRowFromDiscovery(
  row: ModelProviderFormRow,
  payload: DiscoveredModelPayload,
): ModelProviderFormRow {
  const next = { ...row };
  if (!next.displayName.trim()) next.displayName = payload.displayName?.trim() || payload.id;
  if (!next.contextWindow.trim() && payload.contextWindow != null) {
    next.contextWindow = String(payload.contextWindow);
  }
  if (!next.maxOutput.trim() && payload.maxOutput != null) {
    next.maxOutput = String(payload.maxOutput);
  }
  if (payload.inputTypes.length > 0) {
    if (payload.inputTypes.includes('text')) next.inputText = true;
    if (payload.inputTypes.includes('image')) next.inputImage = true;
  }
  if (!next.reasoningEnabled && reasoningEnabledFromPayload(payload.reasoningEfforts)) {
    next.reasoningEnabled = true;
    next.reasoningEfforts = reasoningRowsFromPayload(payload.reasoningEfforts);
  }
  return next;
}

export function mergeSelectedDiscoveredModels(
  existing: ModelProviderFormRow[],
  selected: DiscoveredModelPayload[],
): ModelProviderFormRow[] {
  const byId = new Map(selected.map((m) => [m.id, m]));
  const selectedIds = new Set(selected.map((m) => m.id));

  const base = selected.length > 0 ? existing.filter((row) => !isPlaceholderRow(row)) : existing;

  const normalized = base.map((row) => {
    const id = row.id.trim();
    const payload = id ? byId.get(id) : undefined;
    if (!payload || !selectedIds.has(id)) return row;
    return enrichRowFromDiscovery(row, payload);
  });

  const existingIds = new Set(normalized.map((row) => row.id.trim()).filter(Boolean));
  const toAdd = selected.filter((m) => !existingIds.has(m.id));
  return [...normalized, ...toAdd.map(discoveredModelToFormRow)];
}

/** @deprecated 仅 id 时退化为最小行 */
export function mergeSelectedModelIds(
  existing: ModelProviderFormRow[],
  selectedIds: string[],
): ModelProviderFormRow[] {
  return mergeSelectedDiscoveredModels(
    existing,
    selectedIds.map((id) => ({ id, inputTypes: ['text'] as const })),
  );
}
