import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ensureDesktopProfile } from '../../src/desktop/profile-ensure.js';
import { STANDARD_HEADER } from '../../src/patch/patch-file.js';

let home: string;
const desktop = () => join(home, 'profiles', 'desktop');

const defaultInput = () => ({
  dependencies: { '@local/ui-brand': 'link:/enterprise/plugins/ui-brand' },
  bundles: ['@local/enterprise-publish'],
});

afterEach(() => {
  if (home) rmSync(home, { recursive: true, force: true });
  home = '';
});

describe('ensureDesktopProfile', () => {
  it('两文件都不存在：官方空形态 + 企业依赖与 bundle', () => {
    home = mkdtempSync(join(tmpdir(), 'dsh-desktop-profile-'));
    ensureDesktopProfile(desktop(), defaultInput());

    const pkg = JSON.parse(readFileSync(join(desktop(), 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
      dsh: { profile: { bundles: string[] } };
    };
    expect(pkg.dependencies).toEqual({ '@local/ui-brand': 'link:/enterprise/plugins/ui-brand' });
    expect(pkg.dsh.profile.bundles).toEqual([
      '@deepseek-ai/dsh-base',
      '@deepseek-ai/dsh-web-app',
      '@local/enterprise-publish',
    ]);

    const patch = readFileSync(join(desktop(), 'cordis.patch.yml'), 'utf8');
    expect(patch.startsWith(STANDARD_HEADER[0]!)).toBe(true);
    expect(patch.includes('DSH-ENTERPRISE BLOCK')).toBe(false);

    expect(existsSync(join(desktop(), 'pnpm-workspace.yaml'))).toBe(false);
    expect(existsSync(join(desktop(), 'cordis.yml'))).toBe(false);
  });

  it('只缺 cordis.patch.yml：package.json 字节不变', () => {
    home = mkdtempSync(join(tmpdir(), 'dsh-desktop-profile-'));
    mkdirSync(desktop(), { recursive: true });

    const pkgBefore = `${JSON.stringify(
      {
        name: 'dsh-profile-desktop',
        private: true,
        dependencies: { 'third-pkg': 'file:/cache/third.tar' },
        dsh: {
          profile: {
            bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', 'third-pkg'],
          },
        },
      },
      null,
      2,
    )}\n`;
    writeFileSync(join(desktop(), 'package.json'), pkgBefore, 'utf8');

    ensureDesktopProfile(desktop(), { dependencies: {}, bundles: [] });

    expect(readFileSync(join(desktop(), 'package.json'), 'utf8')).toBe(pkgBefore);
    expect(existsSync(join(desktop(), 'cordis.patch.yml'))).toBe(true);
  });

  it('已存在 patch 不因 ensure 改动', () => {
    home = mkdtempSync(join(tmpdir(), 'dsh-desktop-profile-'));
    mkdirSync(desktop(), { recursive: true });
    const patchPath = join(desktop(), 'cordis.patch.yml');
    writeFileSync(patchPath, '- id: user-timer\n  disabled: true\n', 'utf8');
    const patchBefore = readFileSync(patchPath, 'utf8');

    ensureDesktopProfile(desktop(), {
      dependencies: { '@local/a': 'link:/a' },
      bundles: ['@local/a'],
    });

    expect(readFileSync(patchPath, 'utf8')).toBe(patchBefore);
  });
});
