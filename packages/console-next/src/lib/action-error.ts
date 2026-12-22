/**
 * @file 写操作错误映射
 * @desc 研发标准 §8.4：浮层内动作失败按状态码归类并给出固定文案，浮层不关闭（401 除外）。
 *   401 由 App 层统一切登录态，此处只给提示文案；409 透传服务端业务文案并保留 reason 分支键；
 *   422 透传文案并逐条保留红线违例；其余 4xx 透传服务端文案；5xx / 网络给统一重试文案（不含服务器地址）。
 * @author TraeCode
 */
import { ApiError, UnauthorizedError } from '@/api';

/** 红线违例（server 422 `violations` 元素，与 shared RedlineViolation 同形） */
export interface RedlineViolation {
  /** 相对发行物根的 POSIX 路径 */
  path: string;
  /** 违反的规则名 */
  rule: string;
}

/** unauthorized 401 · forbidden 403 · gone 404 · conflict 409 · invalid 422 与其余 4xx · failed 5xx / 网络 */
export type ActionErrorKind =
  'unauthorized' | 'forbidden' | 'gone' | 'conflict' | 'invalid' | 'failed';

export interface ActionError {
  kind: ActionErrorKind;
  message: string;
  /** 409 业务分支键（服务端 `reason`，如 behind / unpackaged）；无则 null */
  reason: string | null;
  /** 422 红线违例逐条；无则空数组 */
  violations: RedlineViolation[];
}

export const ACTION_ERROR_TEXT = {
  unauthorized: '登录已过期，请重新登录',
  forbidden: '当前账号无权执行该操作',
  gone: '对象已不存在，请刷新列表',
  failed: '操作未完成，请重试。持续出现请提供时间与操作对象。',
} as const;

function readViolations(body: Record<string, unknown> | null): RedlineViolation[] {
  const raw = body?.violations;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item: unknown) => {
    if (typeof item !== 'object' || item === null) return [];
    const { path, rule } = item as Record<string, unknown>;
    return typeof path === 'string' && typeof rule === 'string' ? [{ path, rule }] : [];
  });
}

/** 服务端机器错误码 → 中文（§8.2 只做术语映射，已是中文的文案原样透传） */
const SERVER_ERROR_TEXT: Record<string, string> = {
  no_submit_grant: '当前账号不在提交白名单中',
  vault_already_exists: '该知识库已存在，不能再次整包装载',
  invalid_vault_id:
    '知识库标识需以小写字母或数字开头，仅含小写字母、数字、下划线或连字符，最长 64 位',
  invalid_display_name: '显示名不符合要求',
  package_required: '请选择 zip 压缩包',
  package_too_large: '压缩包超过大小上限',
  too_many_entries: '压缩包内文件过多',
  no_markdown_files: '压缩包内没有 Markdown 文档',
  invalid_entry: '压缩包包含不安全的路径',
  unexpected_field: '上传内容含不被接受的字段',
  unknown_accounts: '名单里有不存在的账号',
  unknown_usernames: '名单里有不存在的用户名',
  vault_not_loaded: '知识库目录尚未就位',
  vault_not_registered: '知识库不存在',
  invalid_id: '标识格式不正确',
  runtime_image_missing: '云 home 镜像不存在',
  runtime_install_failed: '运行时安装失败',
  install_version_mismatch: '装完后 dsh --version 与所选版本不一致',
  runtime_not_ready: '该版本的云端验收尚未通过，请刷新查看状态。',
};

function localize(message: string, body: Record<string, unknown> | null): string {
  if (message === 'incompatible_dsh') {
    const declared = typeof body?.declared === 'string' ? body.declared : null;
    const anchor = typeof body?.anchor === 'string' ? body.anchor : null;
    const extra = [declared ? `声明 ${declared}` : null, anchor ? `当前锚 ${anchor}` : null].filter(
      (part): part is string => part !== null,
    );
    return extra.length > 0
      ? `与当前桌面版本不兼容（${extra.join('，')}）`
      : '与当前桌面版本不兼容';
  }
  return SERVER_ERROR_TEXT[message] ?? message;
}

function build(kind: ActionErrorKind, message: string, extra?: Partial<ActionError>): ActionError {
  return { kind, message, reason: null, violations: [], ...extra };
}

/** 把写操作抛出的任意异常归类为 §8.4 的呈现模型 */
export function toActionError(error: unknown): ActionError {
  if (error instanceof UnauthorizedError)
    return build('unauthorized', ACTION_ERROR_TEXT.unauthorized);
  if (!(error instanceof ApiError)) return build('failed', ACTION_ERROR_TEXT.failed);

  const { status, body, message } = error;
  if (status === 403) return build('forbidden', ACTION_ERROR_TEXT.forbidden);
  if (status === 404) return build('gone', ACTION_ERROR_TEXT.gone);
  if (status === 409) {
    return build('conflict', localize(message, body), {
      reason: typeof body?.reason === 'string' ? body.reason : null,
    });
  }
  if (status >= 400 && status < 500) {
    return build('invalid', localize(message, body), { violations: readViolations(body) });
  }
  return build('failed', ACTION_ERROR_TEXT.failed);
}
