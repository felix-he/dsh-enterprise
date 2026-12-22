/**
 * @file DeepSeek 官方密钥表单单测
 * @author felix-he
 */
import { describe, expect, it } from 'vitest';

import {
  assertNoPlaintextInAdminView,
  deepseekApiKeyFormSchema,
  toPutPayload,
} from '../../src/lib/deepseek-api-key-form';

describe('deepseekApiKeyFormSchema', () => {
  it('裁剪空白；空字符串表示留空保留', () => {
    expect(deepseekApiKeyFormSchema.parse({ deepseekApiKey: '' })).toEqual({ deepseekApiKey: '' });
    expect(deepseekApiKeyFormSchema.parse({ deepseekApiKey: '  sk-x  ' })).toEqual({
      deepseekApiKey: 'sk-x',
    });
  });
});

describe('toPutPayload', () => {
  it('有密钥时写入 PUT 体；空体保留服务端密钥', () => {
    expect(toPutPayload({ deepseekApiKey: 'sk-new' })).toEqual({ deepseekApiKey: 'sk-new' });
    expect(toPutPayload({ deepseekApiKey: '' })).toEqual({});
  });
});

describe('assertNoPlaintextInAdminView', () => {
  it('允许 saved 布尔态', () => {
    expect(() => assertNoPlaintextInAdminView({ saved: true })).not.toThrow();
  });

  it('拒绝下发字段与疑似 sk- 明文', () => {
    expect(() => assertNoPlaintextInAdminView({ deepseekApiKey: 'x' })).toThrow();
    expect(() => assertNoPlaintextInAdminView({ saved: true, secret: 'sk-abcdefghij' })).toThrow();
  });
});
