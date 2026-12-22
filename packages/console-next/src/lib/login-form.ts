/**
 * @file 登录表单规则与提交级错误文案
 * @desc 登录只做必填（原型 login.html：空用户名「请输入用户名」、空密码「请输入密码」），
 *   不复用 §8.2 的开号规则：服务端登录接受 1–64 位任意用户名，密码强度由开号时约束。
 *   401 文案与认证路由逐字一致（「用户名或密码错误」）；api() 丢弃 401 响应体，故在此写死。
 *   5xx 与网络失败用 §12.4 固定句，不展示服务器地址。
 * @author felix
 */
import { z } from 'zod';

import { ApiError, UnauthorizedError } from '@/api';

export const LOGIN_FIELD_MESSAGES = {
  username: '请输入用户名',
  password: '请输入密码',
} as const;

/** 凭据错误：与 POST /api/auth/login 的 401 error 逐字一致 */
export const LOGIN_CREDENTIAL_MESSAGE = '用户名或密码错误';

/** §12.4 网络失败 */
export const LOGIN_RETRY_MESSAGE = '操作未完成，请重试。持续出现请提供时间与操作对象。';

/** 原型成功过渡停留时间 */
export const LOGIN_REDIRECT_MS = 1800;

export const loginSchema = z.object({
  username: z.string().trim().min(1, LOGIN_FIELD_MESSAGES.username),
  password: z.string().min(1, LOGIN_FIELD_MESSAGES.password),
});

export type LoginValues = z.infer<typeof loginSchema>;

/**
 * 登录提交失败的表单级文案（Alert，不用 toast）
 * @param error 请求抛出的错误
 * @returns 展示给用户的单句文案
 */
export function loginFailureMessage(error: unknown): string {
  if (error instanceof UnauthorizedError) return LOGIN_CREDENTIAL_MESSAGE;
  if (error instanceof ApiError && error.status < 500 && error.message) return error.message;
  return LOGIN_RETRY_MESSAGE;
}
