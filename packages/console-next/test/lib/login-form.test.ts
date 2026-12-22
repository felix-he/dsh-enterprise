/**
 * @file 登录表单规则单测
 * @desc 必填文案按原型逐字；401 与重试句不漂移；开号用的用户名正则不套到登录
 * @author felix
 */
import { describe, expect, it } from 'vitest';

import { ApiError, UnauthorizedError } from '../../src/api';
import {
  LOGIN_CREDENTIAL_MESSAGE,
  LOGIN_FIELD_MESSAGES,
  LOGIN_RETRY_MESSAGE,
  loginFailureMessage,
  loginSchema,
} from '../../src/lib/login-form';

describe('login-form', () => {
  it('只拒绝空用户名和空密码，不套用开号正则', () => {
    expect(loginSchema.parse({ username: '  Zhang ', password: 'x' })).toEqual({
      username: 'Zhang',
      password: 'x',
    });
    const empty = loginSchema.safeParse({ username: '   ', password: '' });
    expect(empty.success).toBe(false);
    if (!empty.success) {
      const messages = empty.error.issues.map((issue) => issue.message);
      expect(messages).toContain(LOGIN_FIELD_MESSAGES.username);
      expect(messages).toContain(LOGIN_FIELD_MESSAGES.password);
    }
  });

  it('401 用凭据错误文案，5xx 与网络失败用固定重试句', () => {
    expect(loginFailureMessage(new UnauthorizedError())).toBe(LOGIN_CREDENTIAL_MESSAGE);
    expect(loginFailureMessage(new ApiError('用户名已存在', 409))).toBe('用户名已存在');
    expect(loginFailureMessage(new ApiError('internal', 500))).toBe(LOGIN_RETRY_MESSAGE);
    expect(loginFailureMessage(new TypeError('Failed to fetch'))).toBe(LOGIN_RETRY_MESSAGE);
  });
});
