// 红线扫描测试：违规样本全检出 + 干净产物零命中
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { scanRedline } from '../../src/artifact/redline.js';

const cleanups: string[] = [];
afterEach(() => {
  for (const dir of cleanups.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const mk = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'redline-test-'));
  cleanups.push(dir);
  return dir;
};

describe('scanRedline', () => {
  it('干净产物零命中', async () => {
    const dir = mk();
    mkdirSync(join(dir, 'profiles', 'desktop'), { recursive: true });
    writeFileSync(join(dir, 'profiles', 'desktop', 'cordis.patch.yml'), '# ok\n[]\n', 'utf8');
    expect(scanRedline(dir)).toEqual([]);
  });

  it('顶层运行时状态目录检出', async () => {
    const dir = mk();
    mkdirSync(join(dir, 'sessions', 'x'), { recursive: true });
    const v = scanRedline(dir);
    expect(v).toHaveLength(1);
    expect(v[0]?.path).toBe('sessions');
  });

  it('profile 内混入状态检出（.mnemon / .plugin-manager / .backup-*）', async () => {
    const dir = mk();
    const p = join(dir, 'profiles', 'desktop');
    mkdirSync(join(p, '.mnemon'), { recursive: true });
    mkdirSync(join(p, '.plugin-manager'), { recursive: true });
    mkdirSync(join(p, '.backup-20260101'), { recursive: true });
    const paths = scanRedline(dir).map((x) => x.path);
    expect(paths).toContain('profiles/desktop/.mnemon');
    expect(paths).toContain('profiles/desktop/.plugin-manager');
    expect(paths).toContain('profiles/desktop/.backup-20260101');
  });

  it('凭据/身份/设置文件任意深度检出', async () => {
    const dir = mk();
    const p = join(dir, 'profiles', 'web', 'deep');
    mkdirSync(p, { recursive: true });
    writeFileSync(join(p, '.credentials.yaml'), 'x', 'utf8');
    writeFileSync(join(dir, '.anonymous-user-id'), 'x', 'utf8');
    const paths = scanRedline(dir).map((x) => x.path);
    expect(paths).toContain('profiles/web/deep/.credentials.yaml');
    expect(paths).toContain('.anonymous-user-id');
  });

  it('.git 目录检出', async () => {
    const dir = mk();
    mkdirSync(join(dir, '.git', 'objects'), { recursive: true });
    expect(scanRedline(dir)[0]?.path).toBe('.git');
  });
});
