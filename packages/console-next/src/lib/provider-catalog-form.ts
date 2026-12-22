/**
 * @file 提供商目录表单规则
 * @desc 与服务端单条校验对齐：id、显示名、至少一组协议与地址，组内不可重复。
 * @author felix-he
 */
import { z } from 'zod';

/** 协议存储值与界面显示名。提交与落库只用 value。 */
export const PROVIDER_PROTOCOLS = [
  { value: 'openai-completions', label: 'OpenAI Chat Completions' },
  { value: 'openai-responses', label: 'OpenAI Responses' },
  { value: 'anthropic-messages', label: 'Anthropic Messages' },
] as const;

export const PROVIDER_PROTOCOL_VALUES = [
  PROVIDER_PROTOCOLS[0].value,
  PROVIDER_PROTOCOLS[1].value,
  PROVIDER_PROTOCOLS[2].value,
] as const;

export const CATALOG_FORM_ERRORS = {
  providerId: '提供商 id 须为小写字母、数字或连字符',
  providerIdTaken: '提供商 id 已存在',
  displayName: '显示名不能为空',
  endpointRequired: '每个提供商至少保留一组 API 协议与地址',
  baseUrl: 'API 地址不能为空',
  endpointDup: '同一提供商内协议与地址不能重复',
} as const;

export const providerCatalogFormSchema = z.object({
  providerId: z
    .string()
    .trim()
    .regex(/^[a-z0-9-]+$/, CATALOG_FORM_ERRORS.providerId),
  displayName: z.string().trim().min(1, CATALOG_FORM_ERRORS.displayName),
  endpoints: z
    .array(
      z.object({
        protocol: z.enum(PROVIDER_PROTOCOL_VALUES),
        baseUrl: z.string().trim().min(1, CATALOG_FORM_ERRORS.baseUrl),
      }),
    )
    .min(1, CATALOG_FORM_ERRORS.endpointRequired)
    .superRefine((endpoints, ctx) => {
      const seen = new Set<string>();
      endpoints.forEach((endpoint, index) => {
        const key = `${endpoint.protocol}\n${endpoint.baseUrl}`;
        if (seen.has(key)) {
          ctx.addIssue({
            code: 'custom',
            message: CATALOG_FORM_ERRORS.endpointDup,
            path: [index, 'baseUrl'],
          });
          return;
        }
        seen.add(key);
      });
    }),
});

export type ProviderCatalogFormValues = z.infer<typeof providerCatalogFormSchema>;
