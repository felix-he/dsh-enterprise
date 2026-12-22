/**
 * @file 表单字段规则单测
 * @desc 覆盖 §8.2 各字段的边界值与错误文案逐字一致
 * @author TraeCode
 */
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';

import {
  FIELD_MESSAGES,
  displayNameField,
  fileField,
  grantAccountsField,
  passwordField,
  reasonField,
  roleField,
  usernameField,
  versionField,
} from '../../src/lib/form-rules';

function message(schema: z.ZodType, value: unknown): string | null {
  const result = schema.safeParse(value);
  return result.success ? null : (result.error.issues[0]?.message ?? null);
}

describe('form-rules', () => {
  it('用户名 3–32 位且以字母或数字开头', () => {
    expect(message(usernameField, 'zhang.san')).toBeNull();
    expect(message(usernameField, 'abc')).toBeNull();
    expect(message(usernameField, 'a'.repeat(32))).toBeNull();
    expect(message(usernameField, 'ab')).toBe(FIELD_MESSAGES.username);
    expect(message(usernameField, '.abc')).toBe(FIELD_MESSAGES.username);
    expect(message(usernameField, 'Zhang')).toBe(FIELD_MESSAGES.username);
    expect(message(usernameField, 'a'.repeat(33))).toBe(FIELD_MESSAGES.username);
  });

  it('显示名 trim 后 1–32 字', () => {
    expect(displayNameField.parse('  张三 ')).toBe('张三');
    expect(message(displayNameField, '   ')).toBe('请输入显示名（1–32 字）');
    expect(message(displayNameField, '名'.repeat(33))).toBe(FIELD_MESSAGES.displayName);
  });

  it('密码 8–128 位，不校验强度', () => {
    expect(message(passwordField, 'aaaaaaaa')).toBeNull();
    expect(message(passwordField, 'a'.repeat(7))).toBe('密码需 8–128 位');
    expect(message(passwordField, 'a'.repeat(129))).toBe(FIELD_MESSAGES.password);
  });

  it('角色、版本号、文件', () => {
    expect(message(roleField, 'user')).toBeNull();
    expect(message(roleField, 'editor')).toBe('请选择角色');
    expect(message(versionField, '3.9.1')).toBeNull();
    expect(message(versionField, '0.2.2-rc.5')).toBeNull();
    expect(message(versionField, '3.9')).toBe(FIELD_MESSAGES.version);
    expect(message(versionField, '0.2.2-')).toBe(FIELD_MESSAGES.version);
    expect(message(fileField, new File(['x'], 'a.zip'))).toBeNull();
    expect(message(fileField, undefined)).toBe('请选择文件');
  });

  it('原因 trim 后 4–200 字；授权名单至少 1 个', () => {
    expect(message(reasonField, '员工离职')).toBeNull();
    expect(message(reasonField, ' 离职 ')).toBe('请填写原因（至少 4 字），将写入操作记录');
    expect(message(grantAccountsField, ['acc_01'])).toBeNull();
    expect(message(grantAccountsField, [])).toBe('至少选择一个账号');
  });
});
