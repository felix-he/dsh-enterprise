// refreshEnterpriseAccountIdentity / 快照文件契约：仅 username+displayName；401 删文件；其它失败保留
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, fetchMe } from '../src/api.js';
import {
  enterpriseAccountPath,
  refreshEnterpriseAccountIdentity,
  removeEnterpriseAccountFile,
  writeEnterpriseAccountFile,
} from '../src/enterprise-account.js';
import * as config from '../src/config.js';

vi.mock('../src/api.js', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../src/api.js')>();
  return { ...mod, fetchMe: vi.fn() };
});

let homeDir: string | undefined;

afterEach(() => {
  if (homeDir) rmSync(homeDir, { recursive: true, force: true });
  homeDir = undefined;
  vi.mocked(fetchMe).mockReset();
  vi.restoreAllMocks();
});

function newHome(): string {
  homeDir = mkdtempSync(join(tmpdir(), 'dsh-ent-acct-'));
  return homeDir;
}

describe('writeEnterpriseAccountFile', () => {
  it('只写入 username 与 displayName', () => {
    const dir = newHome();
    writeEnterpriseAccountFile(dir, { username: 'alice', displayName: 'Alice' });
    const raw = JSON.parse(readFileSync(enterpriseAccountPath(dir), 'utf8')) as Record<
      string,
      unknown
    >;
    expect(Object.keys(raw).sort()).toEqual(['displayName', 'username']);
    expect(raw).toEqual({ username: 'alice', displayName: 'Alice' });
  });
});

describe('refreshEnterpriseAccountIdentity', () => {
  it('成功时刷新文件', async () => {
    const dir = newHome();
    vi.mocked(fetchMe).mockResolvedValue({ username: 'bob', displayName: null });
    vi.spyOn(config, 'loadSession').mockReturnValue({
      token: 't',
      expiresAt: '2099-01-01T00:00:00.000Z',
      username: 'bob',
    });
    await refreshEnterpriseAccountIdentity(
      { serverUrl: 'http://x', desktopExePath: '', desktopRuntimeJson: '' },
      dir,
    );
    expect(JSON.parse(readFileSync(enterpriseAccountPath(dir), 'utf8'))).toEqual({
      username: 'bob',
      displayName: null,
    });
  });

  it('401 删除已有快照且不抛出', async () => {
    const dir = newHome();
    writeEnterpriseAccountFile(dir, { username: 'old', displayName: 'Old' });
    vi.mocked(fetchMe).mockRejectedValue(new ApiError(401, '未授权'));
    vi.spyOn(config, 'loadSession').mockReturnValue({
      token: 't',
      expiresAt: '2099-01-01T00:00:00.000Z',
      username: 'old',
    });
    await expect(
      refreshEnterpriseAccountIdentity(
        { serverUrl: 'http://x', desktopExePath: '', desktopRuntimeJson: '' },
        dir,
      ),
    ).resolves.toBeUndefined();
    expect(existsSync(enterpriseAccountPath(dir))).toBe(false);
  });

  it('其它失败保留旧文件且不抛出', async () => {
    const dir = newHome();
    writeEnterpriseAccountFile(dir, { username: 'keep', displayName: 'Keep' });
    vi.mocked(fetchMe).mockRejectedValue(new Error('network'));
    vi.spyOn(config, 'loadSession').mockReturnValue({
      token: 't',
      expiresAt: '2099-01-01T00:00:00.000Z',
      username: 'keep',
    });
    await refreshEnterpriseAccountIdentity(
      { serverUrl: 'http://x', desktopExePath: '', desktopRuntimeJson: '' },
      dir,
    );
    expect(JSON.parse(readFileSync(enterpriseAccountPath(dir), 'utf8')).username).toBe('keep');
  });

  it('removeEnterpriseAccountFile 幂等', () => {
    const dir = newHome();
    removeEnterpriseAccountFile(dir);
    writeEnterpriseAccountFile(dir, { username: 'x', displayName: null });
    removeEnterpriseAccountFile(dir);
    expect(existsSync(enterpriseAccountPath(dir))).toBe(false);
  });
});
