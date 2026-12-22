/**
 * @file 扩展条目删除路由测试
 * @desc 验证管理员门禁、已上架版本拦截与删除后的存储清理反馈。
 * @author felix-he
 */
import Fastify from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  extensionExists: true,
  role: 'admin' as 'admin' | 'user' | null,
  versions: [] as Array<{ status: 'draft' | 'published' | 'unpublished'; bundlePath: string }>,
  selectCount: 0,
  deleteCount: 0,
  bundleCleanupFailures: 0,
  purgeBundles: vi.fn(async () => state.bundleCleanupFailures),
}));

vi.mock('../../src/auth/session.js', () => ({
  resolveSession: async () =>
    state.role
      ? {
          id: 'acc-1',
          username: state.role,
          displayName: null,
          role: state.role,
        }
      : null,
}));

vi.mock('../../src/db/index.js', () => {
  const transaction = async (run: (tx: unknown) => Promise<unknown>) => run(db);
  const db = {
    transaction,
    select: () => {
      const selectIndex = state.selectCount++;
      const rows =
        selectIndex === 0
          ? state.extensionExists
            ? [{ id: '00000000-0000-0000-0000-000000000001' }]
            : []
          : state.versions.map(({ status }) => ({ status }));
      const query = {
        from: () => query,
        where: () => query,
        for: () => query,
        limit: async () => rows,
        then: (resolve: (value: unknown[]) => unknown, reject?: (reason: unknown) => unknown) =>
          Promise.resolve(rows).then(resolve, reject),
      };
      return query;
    },
    delete: () => {
      const deleteIndex = state.deleteCount++;
      const query = {
        where: () => query,
        returning: async () => {
          if (deleteIndex === 0) {
            const rows = state.versions.map(({ bundlePath }) => ({ bundlePath }));
            state.versions = [];
            return rows;
          }
          state.extensionExists = false;
          return [{ id: '00000000-0000-0000-0000-000000000001' }];
        },
      };
      return query;
    },
  };
  return { db };
});

vi.mock('../../src/extensions/store.js', () => ({
  purgeExtensionBundles: state.purgeBundles,
}));

import { extensionGovernRoutes } from '../../src/extensions/govern.js';

describe('DELETE /api/extensions/:id', () => {
  const app = Fastify();
  const headers = { authorization: 'Bearer test-token' };

  beforeAll(async () => {
    await app.register(extensionGovernRoutes);
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    state.extensionExists = true;
    state.role = 'admin';
    state.versions = [
      { status: 'draft', bundlePath: 'extensions/example/1.0.0.tar' },
      { status: 'unpublished', bundlePath: 'extensions/example/2.0.0.tar' },
    ];
    state.selectCount = 0;
    state.deleteCount = 0;
    state.bundleCleanupFailures = 0;
    state.purgeBundles.mockClear();
  });

  it('含已上架版本时返回 409 且不删除记录或存储包', async () => {
    state.versions.push({ status: 'published', bundlePath: 'extensions/example/3.0.0.tar' });

    const response = await app.inject({
      method: 'DELETE',
      url: '/api/extensions/00000000-0000-0000-0000-000000000001',
      headers,
    });

    expect(response.statusCode).toBe(409);
    expect(state.extensionExists).toBe(true);
    expect(state.deleteCount).toBe(0);
    expect(state.purgeBundles).not.toHaveBeenCalled();
  });

  it('所有版本未上架时删除记录并清理 RETURNING 收集的包路径', async () => {
    state.bundleCleanupFailures = 1;

    const response = await app.inject({
      method: 'DELETE',
      url: '/api/extensions/00000000-0000-0000-0000-000000000001',
      headers,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ deleted: true, warning: expect.any(String) });
    expect(state.extensionExists).toBe(false);
    expect(state.versions).toEqual([]);
    expect(state.purgeBundles).toHaveBeenCalledWith([
      'extensions/example/1.0.0.tar',
      'extensions/example/2.0.0.tar',
    ]);
  });

  it('非管理员不能删除', async () => {
    state.role = 'user';

    const response = await app.inject({
      method: 'DELETE',
      url: '/api/extensions/00000000-0000-0000-0000-000000000001',
      headers,
    });

    expect(response.statusCode).toBe(403);
    expect(state.deleteCount).toBe(0);
  });
});
