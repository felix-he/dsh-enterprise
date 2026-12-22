import { afterEach, describe, expect, it, vi } from 'vitest';

const rmMock = vi.hoisted(() => vi.fn<typeof import('node:fs/promises').rm>());

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return { ...actual, rm: rmMock };
});

import { purgeArtifactOnDisk } from '../../src/artifacts/purge-artifact.js';

describe('purgeArtifactOnDisk', () => {
  afterEach(() => {
    rmMock.mockReset();
  });

  it('目录与 tar 均删除成功 → 无 warning', async () => {
    rmMock.mockResolvedValue(undefined);
    const out = await purgeArtifactOnDisk('artifacts/ent-distro/0.7.0.tar');
    expect(out.warning).toBeUndefined();
    expect(rmMock).toHaveBeenCalledTimes(2);
  });

  it('rm 失败 → 返回 warning，文案含落盘清理失败', async () => {
    rmMock.mockRejectedValueOnce(new Error('disk busy'));
    const out = await purgeArtifactOnDisk('artifacts/ent-distro/0.7.0.tar');
    expect(out.warning).toContain('落盘文件清理失败');
    expect(out.warning).toContain('disk busy');
  });
});
