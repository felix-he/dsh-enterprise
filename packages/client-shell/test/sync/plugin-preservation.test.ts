// sync 第三方插件持久化单测：备份面（全量非 @local 条目含 dot pnpm 状态、@local 排除、
// 第三方依赖行与 bundles 条目捕获、lockfile 捕获）、恢复面（实体与 lockfile 回位、依赖行
// 与 bundles 缺席回填——模板与 @local 重注册权威、同名冲突跳过、备份移空即删）、失败窗
// （备份幸存于 home 根 → 无现场备份不被清空 → 恢复步自动收敛）。夹具全部 mkdtempSync。
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  backupThirdPartyPlugins,
  restoreThirdPartyPlugins,
} from '../../src/sync/plugin-preservation.js';

// 夹具根即假企业 home（profiles/ 与 .plugin-backup/ 均在其下）
let home: string;
let profiles: string;

const desktop = () => join(profiles, 'desktop');
const nodeModules = () => join(desktop(), 'node_modules');
const backupDir = () => join(home, '.plugin-backup');

// 装有第三方插件的现场：模板行 + @local 重注册行 + 第三方行（file: 绝对路径形态）；
// node_modules 混布 @local / dot pnpm 状态 / 第三方包实体
function seedInstalledState(): void {
  mkdirSync(join(nodeModules(), 'third-pkg', 'lib'), { recursive: true });
  writeFileSync(
    join(nodeModules(), 'third-pkg', 'package.json'),
    `${JSON.stringify({ name: 'third-pkg', version: '0.1.0' }, null, 2)}\n`,
    'utf8',
  );
  writeFileSync(
    join(nodeModules(), 'third-pkg', 'lib', 'index.js'),
    'export const v = 1;\n',
    'utf8',
  );
  mkdirSync(join(nodeModules(), '@local', 'some-preset'), { recursive: true });
  mkdirSync(join(nodeModules(), '.pnpm'), { recursive: true });
  writeFileSync(join(nodeModules(), '.pnpm', 'lock.yaml'), 'v9\n', 'utf8');
  writeFileSync(join(nodeModules(), '.modules.yaml'), 'layoutVersion: 9\n', 'utf8');
  writeFileSync(
    join(desktop(), 'package.json'),
    `${JSON.stringify(
      {
        name: 'dsh-profile-desktop',
        private: true,
        dependencies: {
          '@local/some-preset': 'link:C:/somewhere',
          'third-pkg': `file:${join(home, '.market-cache', 'e1.tar').replace(/\\/g, '/')}`,
        },
        dsh: {
          profile: {
            bundles: [
              '@deepseek-ai/dsh-base',
              '@deepseek-ai/dsh-web-app',
              '@local/some-preset',
              'third-pkg',
            ],
          },
        },
      },
      null,
      2,
    )}\n`,
    'utf8',
  );
  writeFileSync(join(desktop(), 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n', 'utf8');
}

// 发行物物化后的新模板现场：模板行 + @local 重注册行（无第三方痕迹）
function seedFreshMaterializedState(): void {
  mkdirSync(join(nodeModules(), '@local', 'some-preset'), { recursive: true });
  writeFileSync(
    join(desktop(), 'package.json'),
    `${JSON.stringify(
      {
        name: 'dsh-profile-desktop',
        private: true,
        dependencies: { '@local/some-preset': 'link:C:/new-place' },
        dsh: {
          profile: {
            bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@local/some-preset'],
          },
        },
      },
      null,
      2,
    )}\n`,
    'utf8',
  );
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'dsh-plugin-preservation-'));
  profiles = join(home, 'profiles');
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  home = undefined as unknown as string;
  profiles = undefined as unknown as string;
});

describe('backupThirdPartyPlugins（替换前保全）', () => {
  it('全量非 @local 条目入备份（含 dot pnpm 状态面）、@local 排除、state 与 lockfile 捕获', async () => {
    seedInstalledState();
    await backupThirdPartyPlugins(home, profiles);
    const packages = join(backupDir(), 'packages');
    expect(existsSync(join(packages, 'third-pkg'))).toBe(true);
    expect(existsSync(join(packages, '.pnpm'))).toBe(true);
    expect(existsSync(join(packages, '.modules.yaml'))).toBe(true);
    expect(existsSync(join(packages, '@local'))).toBe(false);
    // 现场仅剩 @local（其余移入备份）
    expect(existsSync(join(nodeModules(), 'third-pkg'))).toBe(false);
    expect(existsSync(join(nodeModules(), '@local'))).toBe(true);
    // state：第三方依赖行（file: 形态原样）与 bundles 第三方条目，@local 与模板 bundles 排除
    const state = JSON.parse(readFileSync(join(backupDir(), 'state.json'), 'utf8'));
    expect(Object.keys(state.dependencies)).toEqual(['third-pkg']);
    expect(state.dependencies['third-pkg']).toContain('file:');
    expect(state.bundles).toEqual(['third-pkg']);
    // lockfile 移入备份（现场消失）
    expect(existsSync(join(backupDir(), 'pnpm-lock.yaml'))).toBe(true);
    expect(existsSync(join(desktop(), 'pnpm-lock.yaml'))).toBe(false);
  });

  it('无 node_modules（未装第三方插件常态）不触碰既有备份（幸存备份保持原样）', async () => {
    mkdirSync(join(backupDir(), 'packages'), { recursive: true }); // 模拟上次中断的幸存备份
    writeFileSync(join(backupDir(), 'packages', 'leftover-pkg'), 'x', 'utf8');
    await backupThirdPartyPlugins(home, profiles);
    expect(existsSync(join(backupDir(), 'packages', 'leftover-pkg'))).toBe(true);
  });
});

describe('restoreThirdPartyPlugins（物化后恢复）', () => {
  it('实体与 lockfile 回位、依赖行与 bundles 缺席回填、备份移空即删', async () => {
    seedInstalledState();
    await backupThirdPartyPlugins(home, profiles);
    // 模拟 sync 整目录替换：现场清空 → 发行物物化（新模板 + @local 重注册）
    rmSync(profiles, { recursive: true, force: true });
    seedFreshMaterializedState();
    await restoreThirdPartyPlugins(home, profiles);

    expect(existsSync(join(nodeModules(), 'third-pkg'))).toBe(true);
    expect(existsSync(join(nodeModules(), '.pnpm'))).toBe(true);
    expect(existsSync(join(nodeModules(), '.modules.yaml'))).toBe(true);
    expect(existsSync(join(desktop(), 'pnpm-lock.yaml'))).toBe(true);
    const pkg = JSON.parse(readFileSync(join(desktop(), 'package.json'), 'utf8'));
    // 模板与 @local 重注册权威 + 第三方行回填（file: 原样）
    expect(Object.keys(pkg.dependencies).sort()).toEqual(['@local/some-preset', 'third-pkg']);
    expect(pkg.dependencies['third-pkg']).toContain('file:');
    expect(pkg.dsh.profile.bundles).toEqual([
      '@deepseek-ai/dsh-base',
      '@deepseek-ai/dsh-web-app',
      '@local/some-preset',
      'third-pkg',
    ]);
    expect(existsSync(backupDir())).toBe(false);
  });

  it('同名冲突跳过（发行物权威：既有实体与行保持、备份值丢弃）', async () => {
    seedInstalledState();
    await backupThirdPartyPlugins(home, profiles);
    rmSync(profiles, { recursive: true, force: true });
    // 发行物物化且该名字已被发行物装配（同名冲突面）
    mkdirSync(join(nodeModules(), 'third-pkg'), { recursive: true });
    writeFileSync(join(nodeModules(), 'third-pkg', 'marker'), 'artifact-version', 'utf8');
    writeFileSync(
      join(desktop(), 'package.json'),
      `${JSON.stringify(
        {
          name: 'dsh-profile-desktop',
          private: true,
          dependencies: { 'third-pkg': 'file:C:/artifact-owned.tar' },
          dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', 'third-pkg'] } },
        },
        null,
        2,
      )}\n`,
      'utf8',
    );
    await restoreThirdPartyPlugins(home, profiles);
    expect(readFileSync(join(nodeModules(), 'third-pkg', 'marker'), 'utf8')).toBe(
      'artifact-version',
    );
    expect(
      JSON.parse(readFileSync(join(desktop(), 'package.json'), 'utf8')).dependencies['third-pkg'],
    ).toBe('file:C:/artifact-owned.tar');
    // 冲突跳过的备份残留随备份目录一并删除（陈旧物）
    expect(existsSync(backupDir())).toBe(false);
  });

  it('无备份（常态）零改动', async () => {
    seedFreshMaterializedState();
    await restoreThirdPartyPlugins(home, profiles);
    expect(existsSync(join(nodeModules(), 'third-pkg'))).toBe(false);
    const pkg = JSON.parse(readFileSync(join(desktop(), 'package.json'), 'utf8'));
    expect(Object.keys(pkg.dependencies)).toEqual(['@local/some-preset']);
  });
});

describe('失败窗（备份幸存 → 下次 sync 自动收敛）', () => {
  it('备份后现场被清（sync 中断）→ 备份幸存 → 无现场备份不清空 → 恢复收敛', async () => {
    seedInstalledState();
    await backupThirdPartyPlugins(home, profiles);
    rmSync(profiles, { recursive: true, force: true }); // 模拟备份后、物化前中断
    expect(existsSync(backupDir())).toBe(true); // home 根幸存
    // 下次 sync：备份步（无现场 → 幸存备份保持）→ 物化 → 恢复
    await backupThirdPartyPlugins(home, profiles);
    seedFreshMaterializedState();
    await restoreThirdPartyPlugins(home, profiles);
    expect(existsSync(join(nodeModules(), 'third-pkg'))).toBe(true);
    const pkg = JSON.parse(readFileSync(join(desktop(), 'package.json'), 'utf8'));
    expect(pkg.dependencies['third-pkg']).toContain('file:');
    expect(existsSync(backupDir())).toBe(false);
  });
});
