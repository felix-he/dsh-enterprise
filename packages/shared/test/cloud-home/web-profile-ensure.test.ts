import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ensureWebProfile } from '../../src/cloud-home/web-profile-ensure.js';

let home: string;

afterEach(() => {
  if (home) rmSync(home, { recursive: true, force: true });
  home = '';
});

describe('ensureWebProfile', () => {
  it('新建 web profile 时 bundles 含 dsh-base 与 dsh-web-app', () => {
    home = mkdtempSync(join(tmpdir(), 'dsh-web-profile-'));
    const webDir = join(home, 'profiles', 'web');
    ensureWebProfile(webDir, { dependencies: {}, bundles: [] });
    const pkg = JSON.parse(readFileSync(join(webDir, 'package.json'), 'utf8')) as {
      dsh: { profile: { bundles: string[] } };
    };
    expect(pkg.dsh.profile.bundles).toEqual(['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app']);
  });

  it('已有 bundle 时不删掉 dsh-web-app', () => {
    home = mkdtempSync(join(tmpdir(), 'dsh-web-profile-merge-'));
    const webDir = join(home, 'profiles', 'web');
    mkdirSync(webDir, { recursive: true });
    const before = `${JSON.stringify(
      {
        name: 'dsh-profile-web',
        private: true,
        dependencies: {},
        dsh: {
          profile: {
            bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', 'third-pkg'],
          },
        },
      },
      null,
      2,
    )}\n`;
    writeFileSync(join(webDir, 'package.json'), before, 'utf8');
    ensureWebProfile(webDir, { dependencies: {}, bundles: [] });
    expect(readFileSync(join(webDir, 'package.json'), 'utf8')).toBe(before);
  });
});
