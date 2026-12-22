/**
 * @file 已保存提供商表单规则
 * @desc 结构校验与提交裁剪；推理按模型写入 models[].reasoningEfforts。
 * @author felix-he
 */
import { z } from 'zod';

import type { AdminReasoningEffort, UpsertProviderBody } from '@/contracts/model-providers';

import { PROVIDER_PROTOCOL_VALUES } from './provider-catalog-form';

/** 与服务端 MODEL_PROFILE_ERRORS 逐字对齐（409 字段映射） */
export const MODEL_PROVIDER_SERVER_ERRORS = {
  providerIdDup: '提供商 id 不能重复',
  catalogIdTaken: '自定义 Provider ID 不能与目录 id 重复',
} as const;

export const MODEL_FORM_ERRORS = {
  providerId: '提供商 id 须为小写字母、数字或连字符',
  displayName: '显示名不能为空',
  baseUrl: 'API 地址不能为空',
  modelRequired: '每个提供商至少保留一个模型',
  modelId: '模型 id 不能为空',
  inputTypes: '输入类型须包含 text 或 image',
  reasoningRequired: '推理等级打开后须至少保留一个非 off 档',
  reasoningSendValue: '推理档位发送值不能为空',
} as const;

const PRESET_LEVELS = new Set(['off', 'low', 'medium', 'high', 'max']);

const reasoningRowSchema = z.object({
  level: z.string().trim(),
  sendValue: z.string().trim(),
});

function validateReasoningEfforts(
  efforts: z.infer<typeof reasoningRowSchema>[],
  ctx: z.RefinementCtx,
  basePath: (string | number)[],
) {
  if (efforts.length === 0) {
    ctx.addIssue({
      code: 'custom',
      message: MODEL_FORM_ERRORS.reasoningRequired,
      path: [...basePath],
    });
    return;
  }
  let hasNonOff = false;
  efforts.forEach((row, index) => {
    const level = row.level;
    if (!level) {
      ctx.addIssue({
        code: 'custom',
        message: MODEL_FORM_ERRORS.reasoningRequired,
        path: [...basePath, index, 'level'],
      });
      return;
    }
    if (level !== 'off') hasNonOff = true;
    if (level !== 'off' && !row.sendValue) {
      ctx.addIssue({
        code: 'custom',
        message: MODEL_FORM_ERRORS.reasoningSendValue,
        path: [...basePath, index, 'sendValue'],
      });
    }
    if (!PRESET_LEVELS.has(level) && !row.sendValue) {
      ctx.addIssue({
        code: 'custom',
        message: MODEL_FORM_ERRORS.reasoningSendValue,
        path: [...basePath, index, 'sendValue'],
      });
    }
  });
  if (!hasNonOff) {
    ctx.addIssue({
      code: 'custom',
      message: MODEL_FORM_ERRORS.reasoningRequired,
      path: [...basePath],
    });
  }
}

const modelRowSchema = z
  .object({
    id: z.string().trim().min(1, MODEL_FORM_ERRORS.modelId),
    displayName: z.string().trim(),
    contextWindow: z.string().trim(),
    maxOutput: z.string().trim(),
    inputText: z.boolean(),
    inputImage: z.boolean(),
    reasoningEnabled: z.boolean(),
    reasoningEfforts: z.array(reasoningRowSchema),
  })
  .superRefine((row, ctx) => {
    if (!row.inputText && !row.inputImage) {
      ctx.addIssue({
        code: 'custom',
        message: MODEL_FORM_ERRORS.inputTypes,
        path: ['inputText'],
      });
    }
    if (row.reasoningEnabled) {
      validateReasoningEfforts(row.reasoningEfforts, ctx, ['reasoningEfforts']);
    }
  });

export const modelProviderFormSchema = z.object({
  kind: z.enum(['catalog', 'custom']),
  providerId: z
    .string()
    .trim()
    .regex(/^[a-z0-9-]+$/, MODEL_FORM_ERRORS.providerId),
  displayName: z.string().trim().min(1, MODEL_FORM_ERRORS.displayName),
  protocol: z.enum(PROVIDER_PROTOCOL_VALUES),
  baseUrl: z.string().trim().min(1, MODEL_FORM_ERRORS.baseUrl),
  apiKey: z.string().transform((value) => value.trim()),
  models: z.array(modelRowSchema).min(1, MODEL_FORM_ERRORS.modelRequired),
});

export type ModelProviderFormValues = z.infer<typeof modelProviderFormSchema>;

export type ModelProviderFormRow = ModelProviderFormValues['models'][number];

export type ModelReasoningRow = ModelProviderFormRow['reasoningEfforts'][number];

function parseOptionalCapacity(raw: string): number | undefined {
  const t = raw.trim();
  if (!t) return undefined;
  const scaled = /^(\d+(?:\.\d+)?)\s*([kKmM])?$/.exec(t);
  if (scaled) {
    let n = Number(scaled[1]);
    const unit = scaled[2]?.toLowerCase();
    if (unit === 'k') n *= 1000;
    if (unit === 'm') n *= 1_000_000;
    if (Number.isFinite(n) && n > 0) return Math.floor(n);
  }
  const n = Number(t);
  if (Number.isFinite(n) && n > 0) return Math.floor(n);
  return undefined;
}

export function defaultReasoningEfforts(): ModelReasoningRow[] {
  return [
    { level: 'off', sendValue: '' },
    { level: 'low', sendValue: 'low' },
    { level: 'medium', sendValue: 'medium' },
    { level: 'high', sendValue: 'high' },
    { level: 'max', sendValue: 'max' },
  ];
}

export function defaultModelRow(): ModelProviderFormRow {
  return {
    id: '',
    displayName: '',
    contextWindow: '',
    maxOutput: '',
    inputText: true,
    inputImage: false,
    reasoningEnabled: false,
    reasoningEfforts: defaultReasoningEfforts(),
  };
}

export function emptyProviderFormValues(
  kind: 'catalog' | 'custom' = 'catalog',
): ModelProviderFormValues {
  return {
    kind,
    providerId: '',
    displayName: '',
    protocol: PROVIDER_PROTOCOL_VALUES[0],
    baseUrl: '',
    apiKey: '',
    models: [defaultModelRow()],
  };
}

function reasoningEnabledFromEfforts(
  efforts: { level: string; sendValue?: string }[] | undefined,
): boolean {
  return !!efforts?.some((r) => r.level.trim() && r.level !== 'off');
}

function formEffortsFromApi(efforts: { level: string; sendValue?: string }[]): ModelReasoningRow[] {
  return efforts.map((r) => ({
    level: r.level,
    sendValue: r.sendValue ?? (r.level === 'off' ? '' : r.level),
  }));
}

export function formValuesFromProvider(row: {
  kind: 'catalog' | 'custom';
  providerId: string;
  displayName: string;
  protocol: ModelProviderFormValues['protocol'];
  baseUrl: string;
  models: {
    id: string;
    displayName?: string;
    contextWindow?: number;
    maxOutput?: number;
    inputTypes: ('text' | 'image')[];
    reasoningEfforts?: { level: string; sendValue?: string }[];
  }[];
  /** 旧库：提供商级推理，读入时作为各模型缺省 */
  reasoningEfforts?: { level: string; sendValue?: string }[];
}): ModelProviderFormValues {
  const legacyEfforts = row.reasoningEfforts;

  return {
    kind: row.kind,
    providerId: row.providerId,
    displayName: row.displayName,
    protocol: row.protocol,
    baseUrl: row.baseUrl,
    apiKey: '',
    models: row.models.map((m) => {
      const efforts = m.reasoningEfforts?.length
        ? m.reasoningEfforts
        : legacyEfforts?.length
          ? legacyEfforts
          : undefined;
      const reasoningOn = reasoningEnabledFromEfforts(efforts);
      const rows = reasoningOn ? formEffortsFromApi(efforts!) : defaultReasoningEfforts();
      return {
        id: m.id,
        displayName: m.displayName ?? '',
        contextWindow: m.contextWindow != null ? String(m.contextWindow) : '',
        maxOutput: m.maxOutput != null ? String(m.maxOutput) : '',
        inputText: m.inputTypes.includes('text'),
        inputImage: m.inputTypes.includes('image'),
        reasoningEnabled: reasoningOn,
        reasoningEfforts: rows.map((e) => ({ ...e })),
      };
    }),
  };
}

export function buildReasoningPayload(
  efforts: ModelReasoningRow[],
): AdminReasoningEffort[] | undefined {
  const rows = efforts
    .filter((r) => r.level.trim())
    .map((r) => {
      const level = r.level.trim();
      const sendValue = r.sendValue.trim();
      if (level === 'off') return { level };
      if (PRESET_LEVELS.has(level)) return { level, sendValue };
      return { level, sendValue };
    });
  return rows.length > 0 ? rows : undefined;
}

export function toUpsertPayload(
  values: ModelProviderFormValues,
  options?: { clearApiKey?: boolean },
): UpsertProviderBody {
  const body: UpsertProviderBody = {
    kind: values.kind,
    providerId: values.providerId,
    displayName: values.displayName,
    protocol: values.protocol,
    baseUrl: values.baseUrl,
    models: values.models.map((m) => {
      const inputTypes: ('text' | 'image')[] = [];
      if (m.inputText) inputTypes.push('text');
      if (m.inputImage) inputTypes.push('image');
      const entry: UpsertProviderBody['models'][number] = {
        id: m.id,
        inputTypes,
      };
      const dn = m.displayName.trim();
      if (dn) entry.displayName = dn;
      const cw = parseOptionalCapacity(m.contextWindow);
      const mo = parseOptionalCapacity(m.maxOutput);
      if (cw != null) entry.contextWindow = cw;
      if (mo != null) entry.maxOutput = mo;
      if (m.reasoningEnabled) {
        const efforts = buildReasoningPayload(m.reasoningEfforts);
        if (efforts) entry.reasoningEfforts = efforts;
      }
      return entry;
    }),
  };

  const apiKey = values.apiKey.trim();
  if (apiKey) body.apiKey = apiKey;
  if (options?.clearApiKey) body.clearApiKey = true;

  return body;
}

/** 服务端 409 error 原文 → 字段错误 */
export function mapProviderFieldError(
  error: { message: string } | string,
): { name: 'providerId'; message: string } | null {
  const message = typeof error === 'string' ? error : error.message;
  if (
    message === MODEL_PROVIDER_SERVER_ERRORS.providerIdDup ||
    message === MODEL_PROVIDER_SERVER_ERRORS.catalogIdTaken
  ) {
    return { name: 'providerId', message };
  }
  return null;
}
