/**
 * @file 表单字段规则
 * @desc 研发标准 §8.2 本期全部字段的 zod 规则与错误文案（唯一真源，文案逐字照抄）。只校验格式与长度，
 *   不复刻服务端业务规则（密码强度、最后管理员、版本冲突等由服务端 4xx 文案承担）
 * @author TraeCode
 */
import { z } from 'zod';

export const FIELD_MESSAGES = {
  username: '3–32 位，小写字母、数字、点、下划线或连字符，且以字母或数字开头',
  displayName: '请输入显示名（1–32 字）',
  password: '密码需 8–128 位',
  role: '请选择角色',
  version: '版本号格式应为 x.y.z 或 x.y.z-预发布',
  file: '请选择文件',
  reason: '请填写原因（至少 4 字），将写入操作记录',
  grantAccounts: '至少选择一个账号',
} as const;

export const usernameField = z
  .string()
  .regex(/^[a-z0-9][a-z0-9._-]{2,31}$/, FIELD_MESSAGES.username);

export const displayNameField = z
  .string()
  .trim()
  .min(1, FIELD_MESSAGES.displayName)
  .max(32, FIELD_MESSAGES.displayName);

export const passwordField = z
  .string()
  .min(8, FIELD_MESSAGES.password)
  .max(128, FIELD_MESSAGES.password);

export const roleField = z.enum(['admin', 'user'], { error: FIELD_MESSAGES.role });

/** 与桌面安装包登记同规则：x.y.z，可选连字符后的预发布标识 */
export const versionField = z
  .string()
  .regex(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/, FIELD_MESSAGES.version);

/** 扩展名由控件 accept 限定；此处只校验已选择 */
export const fileField = z.custom<File>((value) => value instanceof File, FIELD_MESSAGES.file);

export const reasonField = z
  .string()
  .trim()
  .min(4, FIELD_MESSAGES.reason)
  .max(200, FIELD_MESSAGES.reason);

/** 授权名单：全量替换语义，至少 1 个 */
export const grantAccountsField = z.array(z.string()).min(1, FIELD_MESSAGES.grantAccounts);
