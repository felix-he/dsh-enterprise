import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { applyEnterpriseDesktopPatch, parseOverlayContent } from '@dsh-enterprise/shared';
import { mountEnterpriseSuite } from '../../src/sync/suite-mount.js';

let home: string;
let artifact: string;

const desktop = () => join(home, 'profiles', 'desktop');
const artifactEnterprise = () => join(artifact, 'enterprise');

/** 与 suite-mount junctionEntryExists 相同：junction 在部分环境 existsSync 会误报不存在 */
const junctionEntryExists = (parentDir: string, name: string): boolean => {
  try {
    return readdirSync(parentDir).includes(name);
  } catch {
    return false;
  }
};

const UI_MARKER = 'ui-brand-package-marker-v020';
const PUBLISH_MARKER = 'enterprise-publish-marker';

const seedArtifact = (uiBrandName = '@local/ui-brand') => {
  const uiDir = join(artifactEnterprise(), 'plugins', 'ui-brand');
  const publishDir = join(artifactEnterprise(), 'presets', 'enterprise-publish');
  mkdirSync(uiDir, { recursive: true });
  mkdirSync(publishDir, { recursive: true });
  writeFileSync(
    join(uiDir, 'package.json'),
    `${JSON.stringify({ name: uiBrandName, version: '0.2.0' }, null, 2)}\n`,
    'utf8',
  );
  writeFileSync(join(uiDir, UI_MARKER), 'ok\n', 'utf8');
  writeFileSync(
    join(publishDir, 'package.json'),
    `${JSON.stringify(
      {
        name: '@local/enterprise-publish',
        version: '1.0.0',
        dsh: { bundle: true },
      },
      null,
      2,
    )}\n`,
    'utf8',
  );
  writeFileSync(join(publishDir, PUBLISH_MARKER), 'ok\n', 'utf8');
};

const seedHomeDesktop = () => {
  mkdirSync(join(desktop(), 'node_modules', 'third-pkg', 'lib'), { recursive: true });
  mkdirSync(join(desktop(), 'node_modules', '@local'), { recursive: true });
  writeFileSync(
    join(desktop(), 'node_modules', 'third-pkg', 'package.json'),
    `${JSON.stringify({ name: 'third-pkg', version: '0.1.0' }, null, 2)}\n`,
    'utf8',
  );
  writeFileSync(
    join(desktop(), 'node_modules', 'third-pkg', 'lib', 'index.js'),
    'export const v = 1;\n',
  );
  writeFileSync(join(desktop(), 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\noriginal-lock\n', 'utf8');
  const lockBefore = readFileSync(join(desktop(), 'pnpm-lock.yaml'), 'utf8');

  writeFileSync(
    join(desktop(), 'package.json'),
    `${JSON.stringify(
      {
        name: 'dsh-profile-desktop',
        private: true,
        dependencies: {
          'third-pkg': `file:${join(home, '.market-cache', 'e1.tar').replace(/\\/g, '/')}`,
        },
        dsh: {
          profile: {
            bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', 'third-pkg'],
          },
        },
      },
      null,
      2,
    )}\n`,
    'utf8',
  );

  const patchPath = join(desktop(), 'cordis.patch.yml');
  writeFileSync(
    patchPath,
    [
      '- id: user-pref',
      '  disabled: true',
      '- insert:',
      '    - id: ui-brand-ent',
      "      name: '@local/ui-brand-old'",
      '- insert:',
      '    - id: other-ent',
      "      name: '@local/other-suite'",
    ].join('\n') + '\n',
    'utf8',
  );

  return { lockBefore, patchPath };
};

const seedHomePresets = () => {
  const presets = join(home, 'profiles', 'web', 'presets');
  mkdirSync(join(presets, 'ui-brand'), { recursive: true });
  mkdirSync(join(presets, 'other-expert'), { recursive: true });
  writeFileSync(join(presets, 'ui-brand', 'stale.txt'), 'old\n', 'utf8');
  writeFileSync(join(presets, 'other-expert', 'keep.md'), 'expert\n', 'utf8');
  mkdirSync(join(home, 'profiles', 'web'), { recursive: true });
  writeFileSync(join(home, 'profiles', 'web', 'keep.txt'), 'stay\n', 'utf8');
};

afterEach(() => {
  if (home) rmSync(home, { recursive: true, force: true });
  if (artifact) rmSync(artifact, { recursive: true, force: true });
  home = '';
  artifact = '';
});

describe('mountEnterpriseSuite', () => {
  it('挂载套件：enterprise 目录、link、bundle、patch、junction 与 presets 清理', () => {
    home = mkdtempSync(join(tmpdir(), 'dsh-suite-home-'));
    artifact = mkdtempSync(join(tmpdir(), 'dsh-suite-art-'));
    seedArtifact();
    const { lockBefore } = seedHomeDesktop();
    seedHomePresets();

    const mount = mountEnterpriseSuite(home, artifact);
    applyEnterpriseDesktopPatch(join(desktop(), 'cordis.patch.yml'), {
      trim: { version: 0, patches: [] },
      suiteInserts: mount.suiteInserts,
    });

    expect(readFileSync(join(home, 'enterprise', 'plugins', 'ui-brand', UI_MARKER), 'utf8')).toBe(
      'ok\n',
    );
    expect(
      readFileSync(
        join(home, 'enterprise', 'presets', 'enterprise-publish', PUBLISH_MARKER),
        'utf8',
      ),
    ).toBe('ok\n');

    const pkg = JSON.parse(readFileSync(join(desktop(), 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
      dsh: { profile: { bundles: string[] } };
    };
    const uiLink = pkg.dependencies['@local/ui-brand'];
    const publishLink = pkg.dependencies['@local/enterprise-publish'];
    expect(uiLink).toBe(`link:${join(home, 'enterprise', 'plugins', 'ui-brand')}`);
    expect(publishLink).toBe(`link:${join(home, 'enterprise', 'presets', 'enterprise-publish')}`);
    expect(pkg.dsh.profile.bundles).not.toContain('@local/ui-brand');
    expect(pkg.dsh.profile.bundles).toContain('@local/enterprise-publish');
    expect(pkg.dependencies['third-pkg']).toContain('file:');
    expect(pkg.dsh.profile.bundles).toContain('third-pkg');
    expect(pkg.dsh.profile.bundles).toContain('@deepseek-ai/dsh-base');

    const patchRaw = readFileSync(join(desktop(), 'cordis.patch.yml'), 'utf8');
    const patch = parseOverlayContent(patchRaw);
    expect(patch.userLines.some((l) => l.includes('user-pref'))).toBe(true);
    expect(patchRaw.includes('DSH-ENTERPRISE BLOCK')).toBe(false);
    expect(patchRaw).toContain('@local/ui-brand');
    expect(patchRaw).not.toContain('ui-brand-old');
    expect(patchRaw).toContain('other-ent');
    expect(patchRaw).toContain('@local/other-suite');

    const localModules = join(desktop(), 'node_modules', '@local');
    expect(junctionEntryExists(localModules, 'ui-brand')).toBe(true);
    expect(junctionEntryExists(localModules, 'enterprise-publish')).toBe(true);

    expect(existsSync(join(home, 'profiles', 'web', 'presets', 'ui-brand'))).toBe(false);
    expect(existsSync(join(home, 'profiles', 'web', 'presets', 'other-expert'))).toBe(true);
    expect(readFileSync(join(home, 'profiles', 'web', 'keep.txt'), 'utf8')).toBe('stay\n');

    expect(readFileSync(join(desktop(), 'pnpm-lock.yaml'), 'utf8')).toBe(lockBefore);
    expect(existsSync(join(desktop(), 'pnpm-workspace.yaml'))).toBe(false);
    expect(existsSync(join(desktop(), 'cordis.yml'))).toBe(false);
  });

  it('desktop package.json 与 cordis.patch.yml 均缺失：官方空形态 + insert', () => {
    home = mkdtempSync(join(tmpdir(), 'dsh-suite-home-'));
    artifact = mkdtempSync(join(tmpdir(), 'dsh-suite-art-'));
    seedArtifact();
    mkdirSync(desktop(), { recursive: true });

    const mount = mountEnterpriseSuite(home, artifact);
    applyEnterpriseDesktopPatch(join(desktop(), 'cordis.patch.yml'), {
      trim: { version: 0, patches: [] },
      suiteInserts: mount.suiteInserts,
    });

    const pkg = JSON.parse(readFileSync(join(desktop(), 'package.json'), 'utf8')) as {
      name: string;
      dsh: { profile: { bundles: string[] } };
    };
    expect(pkg.name).toBe('dsh-profile-desktop');
    expect(pkg.dsh.profile.bundles).toEqual([
      '@deepseek-ai/dsh-base',
      '@deepseek-ai/dsh-web-app',
      '@local/enterprise-publish',
    ]);

    const patchRaw = readFileSync(join(desktop(), 'cordis.patch.yml'), 'utf8');
    expect(patchRaw).toContain('@local/ui-brand');

    expect(existsSync(join(desktop(), 'pnpm-workspace.yaml'))).toBe(false);
    expect(existsSync(join(desktop(), 'cordis.yml'))).toBe(false);
  });

  it('插件 package.json name 非 @local/<目录名>：抛错且不改写 home enterprise', () => {
    home = mkdtempSync(join(tmpdir(), 'dsh-suite-home-'));
    artifact = mkdtempSync(join(tmpdir(), 'dsh-suite-art-'));
    seedArtifact('wrong/name');
    mkdirSync(desktop(), { recursive: true });

    expect(() => mountEnterpriseSuite(home, artifact)).toThrow(
      'package.json name 必须是 @local/ui-brand',
    );
    expect(existsSync(join(home, 'enterprise', 'plugins', 'ui-brand'))).toBe(false);
  });
});
