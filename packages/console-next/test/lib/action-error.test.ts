/**
 * @file 写操作错误映射单测
 * @desc 覆盖 §8.4 六类归类：401 / 403 / 404 固定文案，409 透传文案与 reason，422 逐条违例（过滤畸形项），
 *   5xx 与非 ApiError 统一重试文案
 * @author TraeCode
 */
import { describe, expect, it } from 'vitest';

import { ApiError, UnauthorizedError } from '../../src/api';
import { ACTION_ERROR_TEXT, toActionError } from '../../src/lib/action-error';

describe('toActionError', () => {
  it('401 / 403 / 404 给固定文案', () => {
    expect(toActionError(new UnauthorizedError())).toMatchObject({
      kind: 'unauthorized',
      message: ACTION_ERROR_TEXT.unauthorized,
    });
    expect(toActionError(new ApiError('forbidden', 403))).toMatchObject({
      kind: 'forbidden',
      message: '当前账号无权执行该操作',
    });
    expect(toActionError(new ApiError('账号不存在', 404))).toMatchObject({
      kind: 'gone',
      message: '对象已不存在，请刷新列表',
    });
  });

  it('409 映射云 home 运行时错误码为中文', () => {
    expect(toActionError(new ApiError('runtime_image_missing', 409)).message).toBe(
      '云 home 镜像不存在',
    );
    expect(toActionError(new ApiError('runtime_install_failed', 409)).message).toBe(
      '运行时安装失败',
    );
    expect(toActionError(new ApiError('install_version_mismatch', 409)).message).toBe(
      '装完后 dsh --version 与所选版本不一致',
    );
  });

  it('409 透传服务端文案并保留 reason 分支键', () => {
    const error = toActionError(
      new ApiError('发布被拒绝（版本适配拦截）', 409, { error: '发布被拒绝', reason: 'behind' }),
    );
    expect(error).toEqual({
      kind: 'conflict',
      message: '发布被拒绝（版本适配拦截）',
      reason: 'behind',
      violations: [],
    });
    expect(toActionError(new ApiError('用户名已存在', 409)).reason).toBeNull();
  });

  it('422 逐条保留违例并过滤畸形项', () => {
    const error = toActionError(
      new ApiError('红线扫描未通过', 422, {
        error: '红线扫描未通过',
        violations: [{ path: 'sessions', rule: '运行时状态目录（顶层）' }, { path: 1 }, null],
      }),
    );
    expect(error.kind).toBe('invalid');
    expect(error.message).toBe('红线扫描未通过');
    expect(error.violations).toEqual([{ path: 'sessions', rule: '运行时状态目录（顶层）' }]);
  });

  it('机器错误码映射为中文，兼容性拦截带上声明与锚', () => {
    expect(toActionError(new ApiError('no_markdown_files', 400)).message).toBe(
      '压缩包内没有 Markdown 文档',
    );
    expect(
      toActionError(
        new ApiError('incompatible_dsh', 422, {
          error: 'incompatible_dsh',
          declared: '>=3.9.0',
          anchor: '3.8.4',
        }),
      ).message,
    ).toBe('与当前桌面版本不兼容（声明 >=3.9.0，当前锚 3.8.4）');
  });

  it('422 无 violations 时只透传 error 文案', () => {
    expect(toActionError(new ApiError('密码不符合要求', 422))).toEqual({
      kind: 'invalid',
      message: '密码不符合要求',
      reason: null,
      violations: [],
    });
  });

  it('5xx 与网络异常给统一重试文案', () => {
    expect(toActionError(new ApiError('boom', 502)).message).toBe(ACTION_ERROR_TEXT.failed);
    expect(toActionError(new TypeError('Failed to fetch'))).toMatchObject({
      kind: 'failed',
      message: '操作未完成，请重试。持续出现请提供时间与操作对象。',
    });
  });
});
