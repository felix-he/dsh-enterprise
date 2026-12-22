/**
 * @file 阅读目录重拉结果
 * @desc 缓存只负责先画；失败不盖掉已有菜单，成功才替换。
 * @author felix-he
 */
import { describe, expect, it } from 'vitest';
import { resolveTreeLoad } from '../src/tree-load.js';

const cached = [{ name: '旧.md', path: '旧.md', type: 'md', title: '旧' }];
const fresh = [{ name: '新.md', path: '新.md', type: 'md', title: '新' }];

describe('resolveTreeLoad', () => {
  it('无缓存且成功：采用响应目录并允许写回', () => {
    expect(resolveTreeLoad(undefined, { ok: true, value: { tree: fresh } })).toEqual({
      nodes: fresh,
      error: null,
      store: true,
    });
  });

  it('成功但响应没有 tree：按空目录写回', () => {
    expect(resolveTreeLoad(undefined, { ok: true, value: {} })).toEqual({
      nodes: [],
      error: null,
      store: true,
    });
  });

  it('无缓存且失败：给出错误，不写缓存', () => {
    const error = { code: 'kb/network', message: '目录加载失败' };
    expect(resolveTreeLoad(undefined, { ok: false, error })).toEqual({
      nodes: undefined,
      error,
      store: false,
    });
  });

  it('有缓存且失败：沿用缓存，不盖成错误', () => {
    expect(
      resolveTreeLoad(cached, {
        ok: false,
        error: { code: 'kb/network', message: '目录加载失败' },
      }),
    ).toEqual({
      nodes: cached,
      error: null,
      store: false,
    });
  });

  it('有缓存且成功：用新目录替换', () => {
    expect(resolveTreeLoad(cached, { ok: true, value: { tree: fresh } })).toEqual({
      nodes: fresh,
      error: null,
      store: true,
    });
  });
});
