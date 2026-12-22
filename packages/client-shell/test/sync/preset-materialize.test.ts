// 权益清单 preset / 副本物化：enterprise/presets 落盘、替换与收敛注册态；
// 不覆盖 enterprise-publish、不写 profiles/web；单次调用覆盖五种盘上场景。
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  materializeAccountPresets,
  type PresetMaterializeItem,
} from '../../src/sync/preset-materialize.js';

const ENTERPRISE_PUBLISH_MARKER = 'enterprise-publish-untouched';

let home: string;

const presetsRoot = () => join(home, 'enterprise', 'presets');
const desktop = () => join(home, 'profiles', 'desktop');
const webPresets = () => join(home, 'profiles', 'web', 'presets');

const readPkg = () =>
  JSON.parse(readFileSync(join(desktop(), 'package.json'), 'utf8')) as {
    dependencies: Record<string, string>;
    dsh: { profile: { bundles: string[] } };
  };

const markerBytes = (rel: string): Buffer => readFileSync(join(presetsRoot(), rel));

const writePresetPackageJson = (destDir: string, presetId: string, useLegacyName = false): void => {
  const name = useLegacyName ? `@local/${presetId}` : `@local/dsh-${presetId}-preset`;
  writeFileSync(
    join(destDir, 'package.json'),
    `${JSON.stringify({ name, private: true, dsh: { bundle: { patch: './cordis.patch.yml' } } }, null, 2)}\n`,
    'utf8',
  );
};

const canonicalFetch = async (item: PresetMaterializeItem, destDir: string): Promise<void> => {
  writeFileSync(join(destDir, 'fresh.txt'), `from-bundle:${item.id}\n`, 'utf8');
  writePresetPackageJson(destDir, item.id, false);
};

const seedDesktopPackage = (): void => {
  mkdirSync(join(desktop(), 'node_modules', '@local'), { recursive: true });
  writeFileSync(
    join(desktop(), 'package.json'),
    `${JSON.stringify(
      {
        name: 'dsh-profile-desktop',
        private: true,
        dependencies: {
          'third-pkg': 'file:C:/market/third-pkg',
          '@local/ui-brand': `link:${join(home, 'enterprise', 'ui-brand')}`,
          '@local/enterprise-publish': `link:${join(presetsRoot(), 'enterprise-publish')}`,
          '@local/expert-old': `link:${join(presetsRoot(), 'expert-old')}`,
          '@local/dsh-expert-old-preset': `link:${join(presetsRoot(), 'expert-old')}`,
          '@local/copy-expert-c': `link:${join(presetsRoot(), 'copy-expert-c')}`,
        },
        dsh: {
          profile: {
            bundles: [
              '@deepseek-ai/dsh-base',
              'third-pkg',
              '@local/ui-brand',
              '@local/enterprise-publish',
              '@local/expert-old',
              '@local/dsh-expert-old-preset',
              '@local/copy-expert-c',
            ],
          },
        },
      },
      null,
      2,
    )}\n`,
    'utf8',
  );
  symlinkSync(
    join(presetsRoot(), 'enterprise-publish'),
    join(desktop(), 'node_modules', '@local', 'enterprise-publish'),
    'junction',
  );
  symlinkSync(
    join(presetsRoot(), 'expert-old'),
    join(desktop(), 'node_modules', '@local', 'expert-old'),
    'junction',
  );
  symlinkSync(
    join(presetsRoot(), 'expert-old'),
    join(desktop(), 'node_modules', '@local', 'dsh-expert-old-preset'),
    'junction',
  );
  symlinkSync(
    join(presetsRoot(), 'copy-expert-c'),
    join(desktop(), 'node_modules', '@local', 'copy-expert-c'),
    'junction',
  );
};

const seedDiskState = (): void => {
  mkdirSync(join(presetsRoot(), 'enterprise-publish'), { recursive: true });
  writeFileSync(
    join(presetsRoot(), 'enterprise-publish', ENTERPRISE_PUBLISH_MARKER),
    'PUBLISH-BYTES\n',
    'utf8',
  );

  mkdirSync(join(presetsRoot(), 'expert-a'), { recursive: true });
  writeFileSync(join(presetsRoot(), 'expert-a', 'stale.txt'), 'old-content\n', 'utf8');

  mkdirSync(join(presetsRoot(), 'expert-old'), { recursive: true });
  writeFileSync(join(presetsRoot(), 'expert-old', 'orphan.txt'), 'orphan\n', 'utf8');

  mkdirSync(join(presetsRoot(), 'copy-expert-b'), { recursive: true });
  writeFileSync(join(presetsRoot(), 'copy-expert-b', 'local-marker.txt'), 'keep-local\n', 'utf8');

  mkdirSync(join(presetsRoot(), 'copy-expert-c'), { recursive: true });
  writeFileSync(join(presetsRoot(), 'copy-expert-c', 'orphan-copy.txt'), 'copy-orphan\n', 'utf8');
};

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'dsh-preset-materialize-'));
  mkdirSync(presetsRoot(), { recursive: true });
  seedDesktopPackage();
  seedDiskState();
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  home = undefined as unknown as string;
});

describe('materializeAccountPresets', () => {
  it('单次调用覆盖替换、孤儿删除、副本保留/撤销注册与新副本下载', async () => {
    const fetchCalls: string[] = [];
    const fetchBundle = vi.fn(async (item: PresetMaterializeItem, destDir: string) => {
      fetchCalls.push(item.id);
      await canonicalFetch(item, destDir);
    });

    const result = await materializeAccountPresets(
      home,
      {
        presets: [
          {
            id: 'expert-a',
            version: '1.0.0',
            bundleUrl: 'https://example.invalid/expert-a.tgz',
            bundleSha256: createHash('sha256').update('expert-a').digest('hex'),
          },
        ],
        copies: [
          {
            id: 'copy-expert-b',
            version: '1.0.0',
            bundleUrl: 'https://example.invalid/copy-b.tgz',
            bundleSha256: createHash('sha256').update('copy-b').digest('hex'),
          },
          {
            id: 'copy-expert-d',
            version: '1.0.0',
            bundleUrl: 'https://example.invalid/copy-d.tgz',
            bundleSha256: createHash('sha256').update('copy-d').digest('hex'),
          },
        ],
      },
      fetchBundle,
    );

    expect(result.downloaded).toEqual(['expert-a', 'copy-expert-d']);
    expect(result.keptLocal).toEqual(['copy-expert-b']);
    expect(fetchCalls).toEqual(['expert-a', 'copy-expert-d']);
    expect(fetchCalls).not.toContain('copy-expert-b');

    const pkg = readPkg();
    const loadName = '@local/dsh-expert-a-preset';

    // 1. expert-a 整目录替换，创造契约装载名
    expect(existsSync(join(presetsRoot(), 'expert-a', 'stale.txt'))).toBe(false);
    expect(readFileSync(join(presetsRoot(), 'expert-a', 'fresh.txt'), 'utf8')).toBe(
      'from-bundle:expert-a\n',
    );
    expect(pkg.dependencies[loadName]).toBe(`link:${join(presetsRoot(), 'expert-a')}`);
    expect(pkg.dsh.profile.bundles).toContain(loadName);
    expect(readdirSync(join(desktop(), 'node_modules', '@local'))).toContain('dsh-expert-a-preset');

    // 2. expert-old 不在清单：删目录与两套注册
    expect(existsSync(join(presetsRoot(), 'expert-old'))).toBe(false);
    expect(pkg.dependencies['@local/expert-old']).toBeUndefined();
    expect(pkg.dependencies['@local/dsh-expert-old-preset']).toBeUndefined();
    expect(pkg.dsh.profile.bundles).not.toContain('@local/expert-old');
    expect(pkg.dsh.profile.bundles).not.toContain('@local/dsh-expert-old-preset');
    expect(readdirSync(join(desktop(), 'node_modules', '@local'))).not.toContain('expert-old');
    expect(readdirSync(join(desktop(), 'node_modules', '@local'))).not.toContain(
      'dsh-expert-old-preset',
    );

    // 3. copy-expert-b 本地保留
    expect(readFileSync(join(presetsRoot(), 'copy-expert-b', 'local-marker.txt'), 'utf8')).toBe(
      'keep-local\n',
    );
    expect(pkg.dependencies['@local/copy-expert-b']).toBe(
      `link:${join(presetsRoot(), 'copy-expert-b')}`,
    );
    expect(pkg.dsh.profile.bundles).toContain('@local/copy-expert-b');

    // 4. copy-expert-c 不在 copies：目录在、注册撤
    expect(existsSync(join(presetsRoot(), 'copy-expert-c'))).toBe(true);
    expect(pkg.dependencies['@local/copy-expert-c']).toBeUndefined();
    expect(pkg.dsh.profile.bundles).not.toContain('@local/copy-expert-c');
    expect(readdirSync(join(desktop(), 'node_modules', '@local'))).not.toContain('copy-expert-c');

    // 5. copy-expert-d 新下载
    expect(readFileSync(join(presetsRoot(), 'copy-expert-d', 'fresh.txt'), 'utf8')).toBe(
      'from-bundle:copy-expert-d\n',
    );
    expect(pkg.dependencies['@local/copy-expert-d']).toBe(
      `link:${join(presetsRoot(), 'copy-expert-d')}`,
    );

    // enterprise-publish 与其它受保护项不变
    expect(markerBytes(`enterprise-publish/${ENTERPRISE_PUBLISH_MARKER}`).toString('utf8')).toBe(
      'PUBLISH-BYTES\n',
    );
    expect(pkg.dependencies['third-pkg']).toBe('file:C:/market/third-pkg');
    expect(pkg.dependencies['@local/ui-brand']).toBe(
      `link:${join(home, 'enterprise', 'ui-brand')}`,
    );
    expect(pkg.dependencies['@local/enterprise-publish']).toBe(
      `link:${join(presetsRoot(), 'enterprise-publish')}`,
    );
    expect(pkg.dsh.profile.bundles).toEqual(
      expect.arrayContaining([
        '@deepseek-ai/dsh-base',
        'third-pkg',
        '@local/ui-brand',
        '@local/enterprise-publish',
      ]),
    );
    expect(existsSync(webPresets())).toBe(false);
  });

  it('创造契约装载时卸掉 profile 里预先存在的 @local/<id> 旧别名', async () => {
    const pkgPath = join(desktop(), 'package.json');
    const seeded = readPkg();
    seeded.dependencies['@local/expert-a'] = `link:${join(presetsRoot(), 'expert-a')}`;
    seeded.dsh.profile.bundles.push('@local/expert-a');
    writeFileSync(pkgPath, `${JSON.stringify(seeded, null, 2)}\n`, 'utf8');
    symlinkSync(
      join(presetsRoot(), 'expert-a'),
      join(desktop(), 'node_modules', '@local', 'expert-a'),
      'junction',
    );

    const fetchBundle = vi.fn(canonicalFetch);
    await materializeAccountPresets(
      home,
      {
        presets: [
          {
            id: 'expert-a',
            version: '1.0.0',
            bundleUrl: 'https://example.invalid/expert-a.tgz',
            bundleSha256: createHash('sha256').update('expert-a').digest('hex'),
          },
        ],
        copies: [],
      },
      fetchBundle,
    );

    const pkg = readPkg();
    expect(pkg.dependencies['@local/dsh-expert-a-preset']).toBe(
      `link:${join(presetsRoot(), 'expert-a')}`,
    );
    expect(pkg.dependencies['@local/expert-a']).toBeUndefined();
    expect(pkg.dsh.profile.bundles).toContain('@local/dsh-expert-a-preset');
    expect(pkg.dsh.profile.bundles).not.toContain('@local/expert-a');
    expect(readdirSync(join(desktop(), 'node_modules', '@local'))).toContain('dsh-expert-a-preset');
    expect(readdirSync(join(desktop(), 'node_modules', '@local'))).not.toContain('expert-a');
  });

  it('旧包 @local/<id> 仍按目录名注册', async () => {
    const fetchBundle = vi.fn(async (item: PresetMaterializeItem, destDir: string) => {
      writeFileSync(join(destDir, 'fresh.txt'), 'legacy\n', 'utf8');
      writePresetPackageJson(destDir, item.id, true);
    });

    await materializeAccountPresets(
      home,
      {
        presets: [
          {
            id: 'expert-legacy',
            version: '1.0.0',
            bundleUrl: 'https://example.invalid/legacy.tgz',
            bundleSha256: createHash('sha256').update('legacy').digest('hex'),
          },
        ],
        copies: [],
      },
      fetchBundle,
    );

    const pkg = readPkg();
    expect(pkg.dependencies['@local/expert-legacy']).toBe(
      `link:${join(presetsRoot(), 'expert-legacy')}`,
    );
    expect(pkg.dsh.profile.bundles).toContain('@local/expert-legacy');
    expect(readdirSync(join(desktop(), 'node_modules', '@local'))).toContain('expert-legacy');
    expect(pkg.dependencies['@local/dsh-expert-legacy-preset']).toBeUndefined();
  });

  it('非法包名抛错且不写入装载名', async () => {
    const fetchBundle = vi.fn(async (item: PresetMaterializeItem, destDir: string) => {
      writeFileSync(
        join(destDir, 'package.json'),
        `${JSON.stringify({ name: '@local/wrong-name' }, null, 2)}\n`,
        'utf8',
      );
    });

    await expect(
      materializeAccountPresets(
        home,
        {
          presets: [
            {
              id: 'expert-bad',
              version: '1.0.0',
              bundleUrl: 'https://example.invalid/bad.tgz',
              bundleSha256: createHash('sha256').update('bad').digest('hex'),
            },
          ],
          copies: [],
        },
        fetchBundle,
      ),
    ).rejects.toThrow(/专家 expert-bad 的 package\.json name 无效/);

    const pkg = readPkg();
    expect(pkg.dependencies['@local/expert-bad']).toBeUndefined();
    expect(pkg.dependencies['@local/dsh-expert-bad-preset']).toBeUndefined();
    expect(pkg.dsh.profile.bundles).not.toContain('@local/expert-bad');
    expect(pkg.dsh.profile.bundles).not.toContain('@local/dsh-expert-bad-preset');
  });

  it('副本按 copyId 注册，不采用包内源专家 name；卸副本不卸源专家别名', async () => {
    const fetchBundle = vi.fn(async (item: PresetMaterializeItem, destDir: string) => {
      writeFileSync(join(destDir, 'fresh.txt'), `copy:${item.id}\n`, 'utf8');
      writeFileSync(
        join(destDir, 'package.json'),
        `${JSON.stringify({ name: '@local/dsh-expert-src-preset' }, null, 2)}\n`,
        'utf8',
      );
    });

    await materializeAccountPresets(
      home,
      {
        presets: [
          {
            id: 'expert-src',
            version: '1.0.0',
            bundleUrl: 'https://example.invalid/src.tgz',
            bundleSha256: createHash('sha256').update('src').digest('hex'),
          },
        ],
        copies: [
          {
            id: 'copy-of-src',
            version: '1.0.0',
            bundleUrl: 'https://example.invalid/copy-src.tgz',
            bundleSha256: createHash('sha256').update('copy-src').digest('hex'),
          },
        ],
      },
      fetchBundle,
    );

    let pkg = readPkg();
    expect(pkg.dependencies['@local/dsh-expert-src-preset']).toBe(
      `link:${join(presetsRoot(), 'expert-src')}`,
    );
    expect(pkg.dependencies['@local/copy-of-src']).toBe(
      `link:${join(presetsRoot(), 'copy-of-src')}`,
    );
    expect(pkg.dependencies['@local/dsh-copy-of-src-preset']).toBeUndefined();

    await materializeAccountPresets(
      home,
      {
        presets: [
          {
            id: 'expert-src',
            version: '1.0.0',
            bundleUrl: 'https://example.invalid/src.tgz',
            bundleSha256: createHash('sha256').update('src').digest('hex'),
          },
        ],
        copies: [],
      },
      fetchBundle,
    );

    pkg = readPkg();
    expect(pkg.dependencies['@local/dsh-expert-src-preset']).toBe(
      `link:${join(presetsRoot(), 'expert-src')}`,
    );
    expect(pkg.dependencies['@local/copy-of-src']).toBeUndefined();
    expect(existsSync(join(presetsRoot(), 'copy-of-src'))).toBe(true);
  });

  it('装载占位为真实目录时物化后变为指向企业副本的 junction', async () => {
    const mountDir = join(desktop(), 'node_modules', '@local', 'dsh-expert-a-preset');
    rmSync(mountDir, { recursive: true, force: true });
    mkdirSync(mountDir, { recursive: true });
    writeFileSync(join(mountDir, 'stale-mount.txt'), 'stale-mount\n', 'utf8');

    const fetchBundle = vi.fn(canonicalFetch);
    await materializeAccountPresets(
      home,
      {
        presets: [
          {
            id: 'expert-a',
            version: '1.0.0',
            bundleUrl: 'https://example.invalid/expert-a.tgz',
            bundleSha256: createHash('sha256').update('expert-a').digest('hex'),
          },
        ],
        copies: [],
      },
      fetchBundle,
    );

    expect(existsSync(join(presetsRoot(), 'expert-a', 'fresh.txt'))).toBe(true);
    expect(existsSync(join(mountDir, 'stale-mount.txt'))).toBe(false);
    expect(readFileSync(join(presetsRoot(), 'expert-a', 'fresh.txt'), 'utf8')).toBe(
      'from-bundle:expert-a\n',
    );
    const pkg = readPkg();
    expect(pkg.dependencies['@local/dsh-expert-a-preset']).toBe(
      `link:${join(presetsRoot(), 'expert-a')}`,
    );
  });

  it('已发布专家 copy-foo 自清单消失时卸两套注册并删目录', async () => {
    const copyFooId = 'copy-foo';
    const fetchBundle = vi.fn(async (_item: PresetMaterializeItem, destDir: string) => {
      writeFileSync(join(destDir, 'fresh.txt'), 'from-bundle:copy-foo\n', 'utf8');
      writePresetPackageJson(destDir, copyFooId, false);
    });

    await materializeAccountPresets(
      home,
      {
        presets: [
          {
            id: copyFooId,
            version: '1.0.0',
            bundleUrl: 'https://example.invalid/copy-foo.tgz',
            bundleSha256: createHash('sha256').update('copy-foo').digest('hex'),
          },
        ],
        copies: [],
      },
      fetchBundle,
    );

    const seeded = readPkg();
    seeded.dependencies['@local/copy-foo'] = `link:${join(presetsRoot(), copyFooId)}`;
    seeded.dsh.profile.bundles.push('@local/copy-foo');
    writeFileSync(join(desktop(), 'package.json'), `${JSON.stringify(seeded, null, 2)}\n`, 'utf8');
    symlinkSync(
      join(presetsRoot(), copyFooId),
      join(desktop(), 'node_modules', '@local', 'copy-foo'),
      'junction',
    );

    await materializeAccountPresets(home, { presets: [], copies: [] }, fetchBundle);

    const pkg = readPkg();
    expect(pkg.dependencies['@local/dsh-copy-foo-preset']).toBeUndefined();
    expect(pkg.dependencies['@local/copy-foo']).toBeUndefined();
    expect(pkg.dsh.profile.bundles).not.toContain('@local/dsh-copy-foo-preset');
    expect(pkg.dsh.profile.bundles).not.toContain('@local/copy-foo');
    expect(existsSync(join(presetsRoot(), copyFooId))).toBe(false);
  });

  it('副本 copy-expert-b 包名为源专家时只卸 @local/<copyId>，源专家装载不受影响', async () => {
    const expertB = 'expert-b';
    const copyExpertB = 'copy-expert-b';

    mkdirSync(join(presetsRoot(), copyExpertB), { recursive: true });
    writeFileSync(
      join(presetsRoot(), copyExpertB, 'package.json'),
      `${JSON.stringify({ name: `@local/dsh-${expertB}-preset` }, null, 2)}\n`,
      'utf8',
    );
    writeFileSync(join(presetsRoot(), copyExpertB, 'copy-only.txt'), 'copy-bytes\n', 'utf8');

    const seeded = readPkg();
    seeded.dependencies[`@local/${copyExpertB}`] = `link:${join(presetsRoot(), copyExpertB)}`;
    seeded.dsh.profile.bundles.push(`@local/${copyExpertB}`);
    writeFileSync(join(desktop(), 'package.json'), `${JSON.stringify(seeded, null, 2)}\n`, 'utf8');
    symlinkSync(
      join(presetsRoot(), copyExpertB),
      join(desktop(), 'node_modules', '@local', copyExpertB),
      'junction',
    );

    const fetchBundle = vi.fn(async (item: PresetMaterializeItem, destDir: string) => {
      await canonicalFetch(item, destDir);
    });

    await materializeAccountPresets(
      home,
      {
        presets: [
          {
            id: expertB,
            version: '1.0.0',
            bundleUrl: 'https://example.invalid/expert-b.tgz',
            bundleSha256: createHash('sha256').update('expert-b').digest('hex'),
          },
        ],
        copies: [],
      },
      fetchBundle,
    );

    const pkg = readPkg();
    expect(existsSync(join(presetsRoot(), copyExpertB, 'copy-only.txt'))).toBe(true);
    expect(pkg.dependencies[`@local/${copyExpertB}`]).toBeUndefined();
    expect(pkg.dsh.profile.bundles).not.toContain(`@local/${copyExpertB}`);
    expect(readdirSync(join(desktop(), 'node_modules', '@local'))).not.toContain(copyExpertB);
    expect(pkg.dependencies[`@local/dsh-${expertB}-preset`]).toBe(
      `link:${join(presetsRoot(), expertB)}`,
    );
    expect(pkg.dsh.profile.bundles).toContain(`@local/dsh-${expertB}-preset`);
  });

  it('presetId 以 copy- 开头时仍按已发布专家物化，收敛阶段不误卸注册', async () => {
    const copyFooId = 'copy-foo';
    mkdirSync(join(presetsRoot(), copyFooId), { recursive: true });
    writeFileSync(join(presetsRoot(), copyFooId, 'stale.txt'), 'stale\n', 'utf8');

    const fetchBundle = vi.fn(async (_item: PresetMaterializeItem, destDir: string) => {
      writeFileSync(join(destDir, 'fresh.txt'), 'from-bundle:copy-foo\n', 'utf8');
      writePresetPackageJson(destDir, copyFooId, false);
    });

    await materializeAccountPresets(
      home,
      {
        presets: [
          {
            id: copyFooId,
            version: '1.0.0',
            bundleUrl: 'https://example.invalid/copy-foo.tgz',
            bundleSha256: createHash('sha256').update('copy-foo').digest('hex'),
          },
        ],
        copies: [],
      },
      fetchBundle,
    );

    const pkg = readPkg();
    expect(existsSync(join(presetsRoot(), copyFooId, 'stale.txt'))).toBe(false);
    expect(readFileSync(join(presetsRoot(), copyFooId, 'fresh.txt'), 'utf8')).toBe(
      'from-bundle:copy-foo\n',
    );
    expect(pkg.dependencies[`@local/dsh-${copyFooId}-preset`]).toBe(
      `link:${join(presetsRoot(), copyFooId)}`,
    );
    expect(pkg.dsh.profile.bundles).toContain(`@local/dsh-${copyFooId}-preset`);
    expect(readdirSync(join(desktop(), 'node_modules', '@local'))).toContain(
      `dsh-${copyFooId}-preset`,
    );
  });

  it('副本 copyId 不以 copy- 开头时仍在 copies[] 则保留目录与注册', async () => {
    const legacyCopyId = 'legacy-copy';
    mkdirSync(join(presetsRoot(), legacyCopyId), { recursive: true });
    writeFileSync(join(presetsRoot(), legacyCopyId, 'local.txt'), 'keep\n', 'utf8');

    const fetchBundle = vi.fn(async () => {});

    await materializeAccountPresets(
      home,
      {
        presets: [],
        copies: [
          {
            id: legacyCopyId,
            version: '1.0.0',
            bundleUrl: 'https://example.invalid/legacy.tgz',
            bundleSha256: createHash('sha256').update('legacy').digest('hex'),
          },
        ],
      },
      fetchBundle,
    );

    const pkg = readPkg();
    expect(existsSync(join(presetsRoot(), legacyCopyId))).toBe(true);
    expect(readFileSync(join(presetsRoot(), legacyCopyId, 'local.txt'), 'utf8')).toBe('keep\n');
    expect(pkg.dependencies[`@local/${legacyCopyId}`]).toBe(
      `link:${join(presetsRoot(), legacyCopyId)}`,
    );
    expect(pkg.dsh.profile.bundles).toContain(`@local/${legacyCopyId}`);
    expect(fetchBundle).not.toHaveBeenCalled();
  });
});
