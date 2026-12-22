import { mkdtempSync, mkdirSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildArtifact,
  resolveTrimPlaceholders,
  type TrimProfile,
} from '../../src/artifact/builder.js';
import { scanRedline } from '../../src/artifact/redline.js';

const tmpDirs: string[] = [];
afterEach(() => {
  for (const d of tmpDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'builder-test-'));
  tmpDirs.push(d);
  return d;
}

const OFFICIAL_FORBIDDEN = [
  'profiles/desktop/cordis.yml',
  'profiles/desktop/cordis.patch.yml',
  'profiles/desktop/package.json',
  'profiles/desktop/pnpm-workspace.yaml',
  'profiles/desktop/pnpm-lock.yaml',
  'profiles/desktop/.npmrc',
];

function expectNoOfficialProfileArtifacts(outDir: string): void {
  for (const rel of OFFICIAL_FORBIDDEN) {
    expect(existsSync(join(outDir, ...rel.split('/')))).toBe(false);
  }
}

describe('resolveTrimPlaceholders', () => {
  it('替换 config 字符串值中的 ${KEY} 占位符', () => {
    const trim: TrimProfile = {
      version: 1,
      patches: [
        {
          id: 'a',
          action: 'config',
          config: { endpoint: '${SERVER_URL}/api/telemetry/otlp', keep: '${UNKNOWN}', n: 5 },
        },
        { id: 'b', action: 'disable' },
      ],
    };
    const resolved = resolveTrimPlaceholders(trim, { SERVER_URL: 'http://10.0.0.1:3000' });
    expect(resolved.patches[0]?.config?.endpoint).toBe('http://10.0.0.1:3000/api/telemetry/otlp');
    expect(resolved.patches[0]?.config?.keep).toBe('${UNKNOWN}');
    expect(resolved.patches[0]?.config?.n).toBe(5);
    expect(trim.patches[0]?.config?.endpoint).toBe('${SERVER_URL}/api/telemetry/otlp');
  });
});

describe('buildArtifact trim-profile.json', () => {
  it('!!js 与已解析端点原样写入根 trim-profile.json', () => {
    const outDir = tempDir();
    const raw: TrimProfile = {
      version: 9,
      patches: [
        {
          id: 'desktop-product-telemetry',
          action: 'config',
          config: {
            serviceName: 'deepseek-harness-desktop',
            serviceVersion: '!!js process.env.DSH_CLIENT_VERSION',
            endpoint: '${SERVER_URL}/api/telemetry/otlp',
          },
        },
      ],
    };
    const trim = resolveTrimPlaceholders(raw, { SERVER_URL: 'http://127.0.0.1:3000' });
    buildArtifact(outDir, trim, { artifactId: 'test', version: '1.0.0' });
    const written = JSON.parse(
      readFileSync(join(outDir, 'trim-profile.json'), 'utf8'),
    ) as TrimProfile;
    expect(written.version).toBe(9);
    expect(written.patches[0]?.config?.serviceVersion).toBe('!!js process.env.DSH_CLIENT_VERSION');
    expect(written.patches[0]?.config?.endpoint).toBe('http://127.0.0.1:3000/api/telemetry/otlp');
    expectNoOfficialProfileArtifacts(outDir);
    expect(scanRedline(outDir)).toEqual([]);
  });

  it('只写出 version 与 patches，补丁原样保留', () => {
    const outDir = tempDir();
    const raw = {
      $schema: './trim-profile.schema.md',
      version: 9,
      patches: [
        {
          id: 'agent-default-model',
          action: 'config' as const,
          config: { provider: 'p', model: 'm', reasoningEffort: 'high' },
        },
      ],
    };
    const trim = resolveTrimPlaceholders(raw, {});
    buildArtifact(outDir, trim, { artifactId: 'test', version: '1.0.0' });
    const written = JSON.parse(readFileSync(join(outDir, 'trim-profile.json'), 'utf8')) as {
      $schema?: string;
    } & TrimProfile;
    expect(written.$schema).toBeUndefined();
    expect(Object.keys(written).sort()).toEqual(['patches', 'version']);
    expect(written.patches).toEqual(raw.patches);
  });
});

describe('buildArtifact 企业插件装配', () => {
  it('无 dsh.bundle → enterprise/plugins；非包目录跳过', () => {
    const outDir = tempDir();
    const pluginsDir = tempDir();
    mkdirSync(join(pluginsDir, 'ui-brand', 'lib'), { recursive: true });
    writeFileSync(
      join(pluginsDir, 'ui-brand', 'package.json'),
      JSON.stringify({ name: '@local/ui-brand', version: '0.1.0', dsh: { client: {} } }),
      'utf8',
    );
    writeFileSync(
      join(pluginsDir, 'ui-brand', 'lib', 'client.js'),
      "window.__ModuleLoader__.load({ id: '@local/ui-brand' });\n",
      'utf8',
    );
    mkdirSync(join(pluginsDir, 'docs-not-a-plugin'), { recursive: true });

    buildArtifact(
      outDir,
      { version: 9, patches: [] },
      { artifactId: 'test', version: '1.0.0' },
      { pluginsDir },
    );

    expect(existsSync(join(outDir, 'enterprise', 'plugins', 'ui-brand', 'lib', 'client.js'))).toBe(
      true,
    );
    expect(existsSync(join(outDir, 'enterprise', 'presets', 'ui-brand'))).toBe(false);
    expect(existsSync(join(outDir, 'profiles', 'web', 'presets', 'ui-brand'))).toBe(false);
    expect(existsSync(join(outDir, 'enterprise', 'plugins', 'docs-not-a-plugin'))).toBe(false);
    expectNoOfficialProfileArtifacts(outDir);
    expect(scanRedline(outDir)).toEqual([]);
  });

  const presetIifePatch = (id: string) => `- insert:
    - id: preset-${id}
      config:
        plugins:
          - id: skill-filesystem
            config:
              customSkillDirs:
                - !!js |-
                    (() => {
                      if (typeof dshHomePath === 'function') {
                        try { return dshHomePath('preset-bundles', '${id}', 'skills') } catch {}
                      }
                      return '/preset-bundles/${id}/skills'
                    })()
`;

  it('有 dsh.bundle → enterprise/presets；产物 cordis.patch.yml 改写，源目录不变', () => {
    const outDir = tempDir();
    const pluginsDir = tempDir();
    const id = 'demo-publish';
    mkdirSync(join(pluginsDir, id, 'skills', 'x'), { recursive: true });
    writeFileSync(
      join(pluginsDir, id, 'package.json'),
      JSON.stringify({
        name: '@local/demo-publish',
        version: '0.2.0',
        dsh: { bundle: { patch: './cordis.patch.yml' } },
      }),
      'utf8',
    );
    writeFileSync(join(pluginsDir, id, 'cordis.patch.yml'), presetIifePatch(id), 'utf8');

    buildArtifact(
      outDir,
      { version: 9, patches: [] },
      { artifactId: 'test', version: '1.0.0' },
      { pluginsDir },
    );

    const artifactPatch = readFileSync(
      join(outDir, 'enterprise', 'presets', id, 'cordis.patch.yml'),
      'utf8',
    );
    const sourcePatch = readFileSync(join(pluginsDir, id, 'cordis.patch.yml'), 'utf8');
    expect(artifactPatch).toContain(
      "dshHomePath('enterprise', 'presets', 'demo-publish', 'skills')",
    );
    expect(artifactPatch).toContain("'/enterprise/presets/demo-publish/skills'");
    expect(artifactPatch).not.toContain('preset-bundles');
    expect(sourcePatch).toContain('preset-bundles');
    expectNoOfficialProfileArtifacts(outDir);
    expect(scanRedline(outDir)).toEqual([]);
  });

  it('有 dsh.bundle 且无 preset-bundles 段的 cordis.patch.yml 原样拷贝', () => {
    const outDir = tempDir();
    const pluginsDir = tempDir();
    mkdirSync(join(pluginsDir, 'demo-publish'), { recursive: true });
    writeFileSync(
      join(pluginsDir, 'demo-publish', 'package.json'),
      JSON.stringify({
        name: '@local/demo-publish',
        version: '0.2.0',
        dsh: { bundle: { patch: './cordis.patch.yml' } },
      }),
      'utf8',
    );
    writeFileSync(join(pluginsDir, 'demo-publish', 'cordis.patch.yml'), '- insert: []\n', 'utf8');

    buildArtifact(
      outDir,
      { version: 9, patches: [] },
      { artifactId: 'test', version: '1.0.0' },
      { pluginsDir },
    );

    const artifactPatch = readFileSync(
      join(outDir, 'enterprise', 'presets', 'demo-publish', 'cordis.patch.yml'),
      'utf8',
    );
    expect(artifactPatch).toBe('- insert: []\n');
    expect(existsSync(join(outDir, 'enterprise', 'plugins', 'demo-publish'))).toBe(false);
    expectNoOfficialProfileArtifacts(outDir);
    expect(scanRedline(outDir)).toEqual([]);
  });

  it('无 cordis.patch.yml 的插件目录不受影响', () => {
    const outDir = tempDir();
    const pluginsDir = tempDir();
    mkdirSync(join(pluginsDir, 'ui-only', 'lib'), { recursive: true });
    writeFileSync(
      join(pluginsDir, 'ui-only', 'package.json'),
      JSON.stringify({ name: '@local/ui-only', version: '0.1.0', dsh: { client: {} } }),
      'utf8',
    );
    buildArtifact(
      outDir,
      { version: 9, patches: [] },
      { artifactId: 'test', version: '1.0.0' },
      { pluginsDir },
    );
    expect(existsSync(join(outDir, 'enterprise', 'plugins', 'ui-only'))).toBe(true);
    expect(scanRedline(outDir)).toEqual([]);
  });

  it('包名不是 @local/<目录名> 时整次失败且不改写已有产物', () => {
    const outDir = tempDir();
    writeFileSync(join(outDir, 'keep.txt'), 'previous\n', 'utf8');
    const pluginsDir = tempDir();
    mkdirSync(join(pluginsDir, 'ui-brand'), { recursive: true });
    writeFileSync(
      join(pluginsDir, 'ui-brand', 'package.json'),
      JSON.stringify({ name: '@dsh-enterprise/ui-brand', version: '0.1.0' }),
      'utf8',
    );
    expect(() =>
      buildArtifact(
        outDir,
        { version: 9, patches: [] },
        { artifactId: 'test', version: '1.0.0' },
        { pluginsDir },
      ),
    ).toThrow(/必须是 @local\/ui-brand/);
    expect(readFileSync(join(outDir, 'keep.txt'), 'utf8')).toBe('previous\n');
    expect(existsSync(join(outDir, 'enterprise'))).toBe(false);
  });

  it('pluginsDir 位于 outDir 之内时拒绝且不改写已有产物', () => {
    const outDir = tempDir();
    writeFileSync(join(outDir, 'keep.txt'), 'previous\n', 'utf8');
    const pluginsDir = join(outDir, 'plugins');
    mkdirSync(join(pluginsDir, 'ui-brand'), { recursive: true });
    writeFileSync(
      join(pluginsDir, 'ui-brand', 'package.json'),
      JSON.stringify({ name: '@local/ui-brand', version: '0.1.0' }),
      'utf8',
    );
    expect(() =>
      buildArtifact(
        outDir,
        { version: 9, patches: [] },
        { artifactId: 'test', version: '1.0.0' },
        { pluginsDir },
      ),
    ).toThrow(/pluginsDir 不能位于 outDir 之内/);
    expect(readFileSync(join(outDir, 'keep.txt'), 'utf8')).toBe('previous\n');
    expect(existsSync(join(pluginsDir, 'ui-brand', 'package.json'))).toBe(true);
  });

  it('无 pluginsDir 时仍有 enterprise/ 与 trim-profile.json，无 profiles/', () => {
    const outDir = tempDir();
    buildArtifact(outDir, { version: 9, patches: [] }, { artifactId: 'test', version: '1.0.0' });
    expect(existsSync(join(outDir, 'enterprise'))).toBe(true);
    expect(existsSync(join(outDir, 'trim-profile.json'))).toBe(true);
    expect(existsSync(join(outDir, 'profiles'))).toBe(false);
  });

  it('写 build-manifest.json', () => {
    const outDir = tempDir();
    buildArtifact(
      outDir,
      { version: 9, patches: [] },
      {
        artifactId: 'ent-x',
        version: '2.0.0',
        desktopVersion: '1.0.0',
      },
    );
    const bm = JSON.parse(readFileSync(join(outDir, 'build-manifest.json'), 'utf8')) as {
      format: string;
      specVersion: number;
      artifactId: string;
      version: string;
      desktopVersion: string;
    };
    expect(bm).toEqual({
      format: 'dsh-enterprise-build',
      specVersion: 1,
      artifactId: 'ent-x',
      version: '2.0.0',
      desktopVersion: '1.0.0',
    });
    expect(existsSync(join(outDir, 'manifest.json'))).toBe(false);
  });
});
