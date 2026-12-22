/**
 * @file DeepSeek 官方密钥表单
 * @desc 留空 PUT 表示保留库内密钥；明文仅经 PUT 体提交，读取态只有 saved 布尔值。
 * @author felix-he
 */
import { z } from 'zod';

import type { DeepseekApiKeyPutBody } from '@/contracts/model-profile';

export const DEEPSEEK_REF_NAME = 'DEEPSEEK_API_KEY';

export const deepseekApiKeyFormSchema = z.object({
  deepseekApiKey: z.string().transform((value) => value.trim()),
});

export type DeepseekApiKeyFormValues = z.infer<typeof deepseekApiKeyFormSchema>;

/** 非空密钥写入；空字符串 → 空体（服务端保留原密钥） */
export function toPutPayload(values: DeepseekApiKeyFormValues): DeepseekApiKeyPutBody {
  if (!values.deepseekApiKey) return {};
  return { deepseekApiKey: values.deepseekApiKey };
}

const SENSITIVE_KEY = /apikey|api_key|deepseekapikey|token|secret|password/i;

/** 测试与契约守卫：管理员视图不得出现 sync 下发字段或疑似密钥明文 */
export function assertNoPlaintextInAdminView(data: unknown, path = 'root'): void {
  if (data === null || data === undefined) return;
  if (typeof data === 'string') {
    if (/^sk-[a-z0-9_-]{8,}$/i.test(data)) {
      throw new Error(`疑似密钥明文出现在 ${path}`);
    }
    return;
  }
  if (Array.isArray(data)) {
    data.forEach((item, index) => assertNoPlaintextInAdminView(item, `${path}[${index}]`));
    return;
  }
  if (typeof data === 'object') {
    for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
      if (key === 'deepseekApiKey' || key === 'catalogProviders' || key === 'customProviders') {
        throw new Error(`管理员契约不得含下发字段 ${key}`);
      }
      if (
        key !== 'apiKeyEnv' &&
        SENSITIVE_KEY.test(key) &&
        typeof value === 'string' &&
        value.length > 0
      ) {
        throw new Error(`管理员契约不得含敏感字段明文 ${key}`);
      }
      assertNoPlaintextInAdminView(value, `${path}.${key}`);
    }
  }
}
