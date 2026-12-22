import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  parseOverlayContent,
  suiteInsertDeclFromPluginDir,
  type TrimProfile,
} from '@dsh-enterprise/shared';
import {
  captureEnterpriseSnapshot,
  reapplyEnterpriseSnapshot,
  requireEnterpriseSnapshotReapplied,
} from '../../src/sync/reapply.js';

let home: string;

const desktop = () => join(home, 'profiles', 'desktop');

const snapshotTrim = (): TrimProfile => ({
  version: 9,
  patches: [{ id: 'some-trimmed', action: 'disable' }],
});

const seedEnterpriseTargets = () => {
  const uiBrand = join(home, 'enterprise', 'plugins', 'ui-brand');
  const expertA = join(home, 'enterprise', 'presets', 'expert-a');
  mkdirSync(uiBrand, { recursive: true });
  mkdirSync(expertA, { recursive: true });
  writeFileSync(
    join(uiBrand, 'package.json'),
    `${JSON.stringify({ name: '@local/ui-brand', version: '0.2.0' }, null, 2)}\n`,
    'utf8',
  );
  writeFileSync(
    join(expertA, 'package.json'),
    `${JSON.stringify({ name: '@local/expert-a', version: '1.0.0', dsh: { bundle: true } }, null, 2)}\n`,
    'utf8',
  );
};

const seedDesktopProfile = () => {
  seedEnterpriseTargets();
  mkdirSync(join(desktop(), 'node_modules', 'third-pkg'), { recursive: true });
  mkdirSync(join(desktop(), 'node_modules', '@local'), { recursive: true });

  const uiLink = `link:${join(home, 'enterprise', 'plugins', 'ui-brand').replace(/\\/g, '/')}`;
  const expertLink = `link:${join(home, 'enterprise', 'presets', 'expert-a').replace(/\\/g, '/')}`;

  writeFileSync(
    join(desktop(), 'package.json'),
    `${JSON.stringify(
      {
        name: 'dsh-profile-desktop',
        private: true,
        dependencies: {
          'third-pkg': 'file:../.market-cache/third-pkg',
          '@local/ui-brand': uiLink,
          '@local/expert-a': expertLink,
        },
        dsh: {
          profile: {
            bundles: [
              '@deepseek-ai/dsh-base',
              '@deepseek-ai/dsh-web-app',
              'third-pkg',
              '@local/enterprise-publish',
              '@local/expert-a',
            ],
          },
        },
      },
      null,
      2,
    )}\n`,
    'utf8',
  );

  const patchPath = join(desktop(), 'cordis.patch.yml');
  writeFileSync(patchPath, '- id: user-timer\n  disabled: true\n', 'utf8');

  captureEnterpriseSnapshot(home, {
    trim: snapshotTrim(),
    suiteInserts: [suiteInsertDeclFromPluginDir('ui-brand', '0.2.0')],
  });
};

afterEach(() => {
  if (home) rmSync(home, { recursive: true, force: true });
  home = '';
});

describe('sync-reapply', () => {
  it('capture 后删除 patch，reapply 写回企业 id、依赖、bundle 与 junction', () => {
    home = mkdtempSync(join(tmpdir(), 'dsh-reapply-home-'));
    seedDesktopProfile();

    const patchPath = join(desktop(), 'cordis.patch.yml');
    rmSync(patchPath, { force: true });

    const result = reapplyEnterpriseSnapshot(home);
    expect(result).toEqual({ applied: true });

    expect(existsSync(patchPath)).toBe(true);
    const patchRaw = readFileSync(patchPath, 'utf8');
    expect(patchRaw).not.toContain('\n[]\n');
    expect(patchRaw.includes('DSH-ENTERPRISE BLOCK')).toBe(false);
    expect(patchRaw).toContain('ui-brand-ent');
    expect(patchRaw).toContain('some-trimmed');

    const patch = parseOverlayContent(patchRaw);
    expect(patch.userLines.join('\n')).not.toContain('user-timer');

    const pkg = JSON.parse(readFileSync(join(desktop(), 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
      dsh: { profile: { bundles: string[] } };
    };
    expect(pkg.dependencies['@local/ui-brand']).toMatch(/^link:/);
    expect(pkg.dependencies['@local/expert-a']).toMatch(/^link:/);
    expect(pkg.dependencies['third-pkg']).toBe('file:../.market-cache/third-pkg');
    expect(pkg.dsh.profile.bundles).toContain('third-pkg');
    expect(pkg.dsh.profile.bundles).toContain('@local/expert-a');
    expect(pkg.dsh.profile.bundles).not.toContain('@local/ui-brand');

    const localNames = readdirSync(join(desktop(), 'node_modules', '@local'));
    expect(localNames).toContain('ui-brand');
    expect(localNames).toContain('expert-a');
  });

  it('reapply 保留登记表外 id（mnemon）并写回企业 trim/insert', () => {
    home = mkdtempSync(join(tmpdir(), 'dsh-reapply-persist-'));
    seedDesktopProfile();

    const patchPath = join(desktop(), 'cordis.patch.yml');
    writeFileSync(
      patchPath,
      [
        '- id: user-timer',
        '  disabled: true',
        '- id: mnemon',
        '  name: dsh-mnemon',
        '- id: user-extra',
        '  disabled: true',
      ].join('\n') + '\n',
      'utf8',
    );

    const result = reapplyEnterpriseSnapshot(home);
    expect(result).toEqual({ applied: true });

    const patchRaw = readFileSync(patchPath, 'utf8');
    expect(patchRaw).toContain('user-timer');
    expect(patchRaw).toContain('mnemon');
    expect(patchRaw).toContain('user-extra');
    expect(patchRaw).toContain('some-trimmed');
    expect(patchRaw.includes('DSH-ENTERPRISE BLOCK')).toBe(false);
  });

  it('requireEnterpriseSnapshotReapplied 无快照抛错且不写企业 id', () => {
    home = mkdtempSync(join(tmpdir(), 'dsh-reapply-req-'));
    mkdirSync(desktop(), { recursive: true });
    const pkgPath = join(desktop(), 'package.json');
    const pkgBody = `${JSON.stringify(
      {
        name: 'dsh-profile-desktop',
        private: true,
        dependencies: { 'third-pkg': 'file:../third' },
        dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } },
      },
      null,
      2,
    )}\n`;
    writeFileSync(pkgPath, pkgBody, 'utf8');

    expect(() => requireEnterpriseSnapshotReapplied(home)).toThrow('请先同步企业装配包');
    expect(readFileSync(pkgPath, 'utf8')).toBe(pkgBody);
    expect(existsSync(join(desktop(), 'cordis.patch.yml'))).toBe(false);
  });

  it('二次 reapply 无 diff 时不改写 patch 与 junction 目录 mtime', () => {
    home = mkdtempSync(join(tmpdir(), 'dsh-reapply-idempotent-'));
    seedDesktopProfile();
    expect(reapplyEnterpriseSnapshot(home)).toEqual({ applied: true });

    const patchPath = join(desktop(), 'cordis.patch.yml');
    const junctionPath = join(desktop(), 'node_modules', '@local', 'ui-brand');
    const patchMtime = statSync(patchPath).mtimeMs;
    const junctionMtime = statSync(junctionPath).mtimeMs;

    expect(reapplyEnterpriseSnapshot(home)).toEqual({ applied: true });

    expect(statSync(patchPath).mtimeMs).toBe(patchMtime);
    expect(statSync(junctionPath).mtimeMs).toBe(junctionMtime);
  });

  it('无快照时不写盘，package.json 字节不变', () => {
    home = mkdtempSync(join(tmpdir(), 'dsh-reapply-miss-'));
    mkdirSync(desktop(), { recursive: true });
    const pkgPath = join(desktop(), 'package.json');
    const pkgBody = `${JSON.stringify(
      {
        name: 'dsh-profile-desktop',
        private: true,
        dependencies: { 'third-pkg': 'file:../third' },
        dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } },
      },
      null,
      2,
    )}\n`;
    writeFileSync(pkgPath, pkgBody, 'utf8');

    const result = reapplyEnterpriseSnapshot(home);
    expect(result).toEqual({ applied: false });
    expect(readFileSync(pkgPath, 'utf8')).toBe(pkgBody);
    expect(existsSync(join(desktop(), 'cordis.patch.yml'))).toBe(false);
  });
});
