/**
 * @file 默认模型表单可选范围
 * @desc 提供商、模型、推理档位必须来自已保存提供商文档；档位未声明则不可提交。
 */
import type { AdminSavedProvider } from '@/contracts/model-providers';
import type { DefaultModelSelection } from '@/contracts/model-profile';

export const EMPTY_DEFAULT_MODEL: DefaultModelSelection = {
  provider: '',
  model: '',
  reasoningEffort: '',
};

export function modelsFor(providers: AdminSavedProvider[], providerId: string) {
  return providers.find((row) => row.providerId === providerId)?.models ?? [];
}

export function reasoningLevelsFor(
  providers: AdminSavedProvider[],
  providerId: string,
  modelId: string,
): string[] {
  const model = modelsFor(providers, providerId).find((row) => row.id === modelId);
  return (model?.reasoningEfforts ?? []).map((effort) => effort.level);
}

/** 三字段齐备且组合、档位都在当前文档中才可提交 */
export function defaultModelCanSubmit(
  providers: AdminSavedProvider[],
  value: DefaultModelSelection,
): boolean {
  if (!value.provider || !value.model || !value.reasoningEffort) return false;
  return reasoningLevelsFor(providers, value.provider, value.model).includes(value.reasoningEffort);
}

/** 已保存值仍在当前文档中时用作表单初值，否则留空 */
export function initialDefaultModel(
  providers: AdminSavedProvider[],
  saved: DefaultModelSelection | null,
): DefaultModelSelection {
  if (!saved || !defaultModelCanSubmit(providers, saved)) return EMPTY_DEFAULT_MODEL;
  return saved;
}
