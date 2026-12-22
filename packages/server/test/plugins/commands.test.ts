// 开发机命令的纯逻辑：发现构建脚本、失败即停、只覆盖已存在的 home 目录、版本号与桌面锚参数
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { decideUploadedManifest } from '../../src/artifacts/upload-decision.js';
import {
  readDesktopVersionArg,
  versionFromLatestResponse,
} from '../../src/artifacts/pack-version.js';
import { listClientBuildPlugins, runClientBuilds } from '../../src/plugins/client-build.js';
import {
  DEV_HOME_NEXT_STEP,
  installBuiltPlugins,
  missingPluginMessage,
} from '../../src/plugins/dev-home.js';

const dirs: string[] = [];
const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'plugin-cmd-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const repoPlugins = fileURLToPath(new URL('../../../enterprise-plugins', import.meta.url));

describe('客户端构建发现', () => {
  it('仓库里带 scripts/build.mjs 的插件按名称排序', () => {
    expect(listClientBuildPlugins(repoPlugins)).toEqual([
      'enterprise-account',
      'kb-panel',
      'market-panel',
    ]);
  });

  it('没有构建脚本的目录不执行；第一个失败后停止', () => {
    const root = tempDir();
    mkdirSync(join(root, 'plain'));
    writeFileSync(join(root, 'plain', 'package.json'), '{}');
    const marker = join(root, 'ran');
    mkdirSync(join(root, 'ok', 'scripts'), { recursive: true });
    writeFileSync(
      join(root, 'ok', 'scripts', 'build.mjs'),
      `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(marker)}, '1');\n`,
    );
    mkdirSync(join(root, 'bad', 'scripts'), { recursive: true });
    writeFileSync(join(root, 'bad', 'scripts', 'build.mjs'), 'process.exit(3);\n');
    const failed = runClientBuilds(root);
    expect(failed).toEqual({ ok: false, name: 'bad', status: 3 });
    expect(existsSync(marker)).toBe(false);

    rmSync(join(root, 'bad'), { recursive: true, force: true });
    const ok = runClientBuilds(root);
    expect(ok).toEqual({ ok: true, names: ['ok'] });
    expect(readFileSync(marker, 'utf8')).toBe('1');
  });
});

describe('装入开发 home', () => {
  it('目录不存在时不写入，并说明需要先同步', () => {
    const plugins = tempDir();
    const home = tempDir();
    mkdirSync(join(plugins, 'market-panel'), { recursive: true });
    const result = installBuiltPlugins(plugins, home, ['market-panel']);
    expect(result).toEqual({ ok: false, missing: ['market-panel'] });
    expect(missingPluginMessage(['market-panel'])).toBe(
      '这个 home 还没有插件 market-panel，需要先完成过一次同步。',
    );
    expect(existsSync(join(home, 'enterprise', 'plugins', 'market-panel'))).toBe(false);
  });

  it('覆盖已有目录内容，包名和 load id 保持 @local', () => {
    const plugins = tempDir();
    const home = tempDir();
    const srcLib = join(plugins, 'market-panel', 'lib');
    mkdirSync(srcLib, { recursive: true });
    writeFileSync(
      join(plugins, 'market-panel', 'package.json'),
      JSON.stringify({ name: '@local/market-panel', version: '0.5.0' }),
    );
    writeFileSync(
      join(srcLib, 'client.js'),
      "window.__ModuleLoader__.load({\n  id: '@local/market-panel',\n});\n",
    );
    const dest = join(home, 'enterprise', 'plugins', 'market-panel');
    mkdirSync(dest, { recursive: true });
    writeFileSync(join(dest, 'stale.txt'), 'old');
    expect(installBuiltPlugins(plugins, home, ['market-panel'])).toEqual({ ok: true });
    expect(existsSync(join(dest, 'stale.txt'))).toBe(false);
    expect(JSON.parse(readFileSync(join(dest, 'package.json'), 'utf8')).name).toBe(
      '@local/market-panel',
    );
    expect(readFileSync(join(dest, 'lib', 'client.js'), 'utf8')).toContain(
      "id: '@local/market-panel'",
    );
    expect(DEV_HOME_NEXT_STEP).toContain('pnpm --filter @dsh-enterprise/client-shell dev start');
  });

  it('覆盖插件目录时不改 profiles/desktop 的 cordis.patch 与 junction 旁路标记', () => {
    const plugins = tempDir();
    const home = tempDir();
    mkdirSync(join(plugins, 'market-panel', 'lib'), { recursive: true });
    writeFileSync(
      join(plugins, 'market-panel', 'package.json'),
      JSON.stringify({ name: '@local/market-panel' }),
    );
    writeFileSync(
      join(plugins, 'market-panel', 'lib', 'client.js'),
      "window.__ModuleLoader__.load({\n  id: '@local/market-panel',\n});\n",
    );
    const dest = join(home, 'enterprise', 'plugins', 'market-panel');
    mkdirSync(dest, { recursive: true });
    writeFileSync(join(dest, 'stale.txt'), 'old');

    const patchPath = join(home, 'profiles', 'desktop', 'cordis.patch.yml');
    mkdirSync(join(home, 'profiles', 'desktop'), { recursive: true });
    const patchBytes = '- insert:\n    - id: keep\n';
    writeFileSync(patchPath, patchBytes);

    const junctionMarker = join(
      home,
      'profiles',
      'desktop',
      'node_modules',
      '@local',
      '.junction-ready',
    );
    mkdirSync(join(home, 'profiles', 'desktop', 'node_modules', '@local'), { recursive: true });
    const markerBytes = 'junction-marker';
    writeFileSync(junctionMarker, markerBytes);

    expect(installBuiltPlugins(plugins, home, ['market-panel'])).toEqual({ ok: true });
    expect(readFileSync(patchPath, 'utf8')).toBe(patchBytes);
    expect(readFileSync(junctionMarker, 'utf8')).toBe(markerBytes);
  });

  it('包名不是 @local/<目录名> 时不写入', () => {
    const plugins = tempDir();
    const home = tempDir();
    mkdirSync(join(plugins, 'kb-panel', 'lib'), { recursive: true });
    writeFileSync(
      join(plugins, 'kb-panel', 'package.json'),
      JSON.stringify({ name: '@dsh-enterprise/kb-panel' }),
    );
    writeFileSync(join(plugins, 'kb-panel', 'lib', 'client.js'), "id: '@dsh-enterprise/kb-panel'");
    const dest = join(home, 'enterprise', 'plugins', 'kb-panel');
    mkdirSync(dest, { recursive: true });
    writeFileSync(join(dest, 'stale.txt'), 'old');
    expect(() => installBuiltPlugins(plugins, home, ['kb-panel'])).toThrow(
      /必须是 @local\/kb-panel/,
    );
    expect(readFileSync(join(dest, 'stale.txt'), 'utf8')).toBe('old');
  });

  it('批量覆盖时任一目标目录不存在则已存在的目录也不改', () => {
    const plugins = tempDir();
    const home = tempDir();
    mkdirSync(join(plugins, 'market-panel'), { recursive: true });
    writeFileSync(
      join(plugins, 'market-panel', 'package.json'),
      JSON.stringify({ name: '@local/market-panel' }),
    );
    const dest = join(home, 'enterprise', 'plugins', 'market-panel');
    mkdirSync(dest, { recursive: true });
    writeFileSync(join(dest, 'untouched.txt'), 'keep');
    const result = installBuiltPlugins(plugins, home, ['market-panel', 'kb-panel']);
    expect(result).toEqual({ ok: false, missing: ['kb-panel'] });
    expect(readFileSync(join(dest, 'untouched.txt'), 'utf8')).toBe('keep');
    expect(existsSync(join(home, 'enterprise', 'plugins', 'kb-panel'))).toBe(false);
  });
});

describe('打包版本与桌面锚', () => {
  it('404 得到 0.1.0，200 取下一补丁位，401 失败', () => {
    expect(versionFromLatestResponse(404, null)).toBe('0.1.0');
    expect(versionFromLatestResponse(200, '1.2.3')).toBe('1.2.4');
    expect(() => versionFromLatestResponse(401, null)).toThrow(/dsh-ent login/);
  });

  it('桌面版本必须显式传入，不读 DESKTOP_RUNTIME_JSON', () => {
    const previous = process.env.DESKTOP_RUNTIME_JSON;
    process.env.DESKTOP_RUNTIME_JSON = 'C:\\runtime.json';
    try {
      expect(readDesktopVersionArg(['--desktop-version', '1.8.0'])).toBe('1.8.0');
      expect(() => readDesktopVersionArg([])).toThrow(/不读取本机 runtime.json/);
    } finally {
      if (previous === undefined) delete process.env.DESKTOP_RUNTIME_JSON;
      else process.env.DESKTOP_RUNTIME_JSON = previous;
    }
  });
});

describe('上传清单判定', () => {
  it('锚不一致、为空或没有当前桌面时拒绝', () => {
    expect(
      decideUploadedManifest(
        { artifactId: 'ent-distro', version: '0.1.0', desktopVersion: '1.0.0' },
        '9.9.9',
      ).ok,
    ).toBe(false);
    expect(
      decideUploadedManifest(
        { artifactId: 'ent-distro', version: '0.1.0', desktopVersion: null },
        '9.9.9',
      ),
    ).toMatchObject({ status: 409 });
    expect(
      decideUploadedManifest(
        { artifactId: 'ent-distro', version: '0.1.0', desktopVersion: '9.9.9' },
        null,
      ),
    ).toMatchObject({ error: '当前没有已发布桌面，不能登记' });
  });

  it('三字段合法且锚一致时接受', () => {
    expect(
      decideUploadedManifest(
        { artifactId: 'ent-distro', version: '0.2.0', desktopVersion: '9.9.9' },
        '9.9.9',
      ),
    ).toEqual({ ok: true, artifactId: 'ent-distro', version: '0.2.0', desktopVersion: '9.9.9' });
  });
});
