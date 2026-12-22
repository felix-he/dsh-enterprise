/**
 * @file 专家版本详情投影单测
 * @desc 覆盖 patch 投影、tar 技能与 capability.json 清单，不连数据库。
 * @author felix-he
 */
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { packTar } from '@dsh-enterprise/shared';
import {
  buildPresetVersionDetail,
  projectPresetBundle,
  projectPresetPatch,
  projectPresetProfile,
} from '../../src/presets/version-detail.js';

const SAMPLE_PATCH = readFileSync(
  fileURLToPath(
    new URL(
      '../../../enterprise-plugins/enterprise-publish/cordis.patch.yml',
      import.meta.url,
    ),
  ),
  'utf8',
);

const JS_PATCH = `- insert:
    - id: preset-throw
      name: '@deepseek-ai/dsh-agent-preset'
      config:
        name: Js探针
        description: 声明探针
        plugins:
          - id: skill-filesystem
            name: '@deepseek-ai/dsh-skill-filesystem'
            config:
              customSkillDirs:
                - !!js |-
                    throw new Error('must not run')
`;

let workDir: string | undefined;

afterEach(() => {
  if (workDir) {
    rmSync(workDir, { recursive: true, force: true });
    workDir = undefined;
  }
  delete process.env.DATA_DIR;
});

async function packFixture(files: Record<string, string>): Promise<string> {
  workDir = mkdtempSync(join(tmpdir(), 'preset-detail-'));
  const root = join(workDir, 'bundle-root');
  mkdirSync(root, { recursive: true });
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  }
  const tarPath = join(workDir, 'bundle.tar');
  await packTar(root, tarPath);
  return tarPath;
}

function ustarRelPath(tarPath: string): string {
  const rel = join('bundles', 'test-preset', '1.0.0.tar');
  const dataDir = join(workDir!, 'data');
  const abs = join(dataDir, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, readFileSync(tarPath));
  process.env.DATA_DIR = dataDir;
  return rel;
}

describe('projectPresetPatch', () => {
  it('从 patch 抽出名称、描述与人格', () => {
    const out = projectPresetPatch(SAMPLE_PATCH);
    expect(out.declaration).toBe('ok');
    expect(out.name).toBe('发布专家');
    expect(out.description).toContain('企业专家发包入口');
    expect(out.persona).toContain('你是发布专家');
  });

  it('@deepseek-ai/ 为 runtime，@local/ 为 bundled', () => {
    const out = projectPresetPatch(SAMPLE_PATCH);
    const persona = out.plugins.find((p) => p.id === 'persona');
    expect(persona?.origin).toBe('runtime');
    expect(persona?.role).toBe('人格');
    expect(persona?.configSummary ?? '').not.toContain('你是发布专家');
    const publish = out.plugins.find((p) => p.id === 'publish-tools');
    expect(publish?.origin).toBe('bundled');
    const pwsh = out.plugins.find((p) => p.id === 'tool-pwsh');
    expect(pwsh?.origin).toBe('runtime');
    expect(pwsh?.role).toBe('PowerShell');
  });

  it('skill-filesystem 摘要不包含 !!js 源码', () => {
    const out = projectPresetPatch(SAMPLE_PATCH);
    const fsPlugin = out.plugins.find((p) => p.id === 'skill-filesystem');
    expect(fsPlugin?.configSummary).toBe('指向本版本包内 skills/');
    expect(fsPlugin?.configSummary).not.toContain('dshHomePath');
  });

  it('!!js 不被执行', () => {
    expect(() => projectPresetPatch(JS_PATCH)).not.toThrow();
    const out = projectPresetPatch(JS_PATCH);
    expect(out.declaration).toBe('ok');
    expect(out.name).toBe('Js探针');
  });

  it('patch 不是合法 YAML 时 declaration 为 unreadable', () => {
    const out = projectPresetPatch('not:\n  valid: [[[ yaml');
    expect(out.declaration).toBe('unreadable');
    expect(out.plugins).toEqual([]);
  });
});

describe('projectPresetProfile', () => {
  it('解析失败时 profile 为 null', () => {
    expect(projectPresetProfile('{')).toBeNull();
  });
});

describe('buildPresetVersionDetail', () => {
  it('响应 bundlePath 与行数据一致', async () => {
    const tarPath = await packFixture({
      'skills/a/SKILL.md': `---
name: solo
description: 单独
---
内容
`,
    });
    const rel = ustarRelPath(tarPath);
    const out = await buildPresetVersionDetail(
      {
        presetId: 'test-preset',
        version: '1.0.0',
        status: 'published',
        bundleSha256: 'deadbeef',
        bundleSize: 42,
        bundlePath: rel,
        patchYaml: SAMPLE_PATCH,
        parentVersionId: null,
        createdAt: new Date('2024-01-01T00:00:00.000Z'),
      },
      null,
    );
    expect(out.bundlePath).toBe(rel);
  });
});

describe('projectPresetBundle', () => {
  it('读取两份合法 SKILL.md，缺 description 的跳过', async () => {
    const tarPath = await packFixture({
      'skills/ok/SKILL.md': `---
name: ok-skill
description: 合法技能
---
# body
`,
      'skills/skip/SKILL.md': `---
name: only-name
---
正文
`,
    });
    const rel = ustarRelPath(tarPath);
    const out = await projectPresetBundle(rel);
    expect(out.skills).toHaveLength(1);
    expect(out.skills[0]?.name).toBe('ok-skill');
    expect(out.toolsManifest).toBe('absent');
  });

  it('有合法 capability.json 时解析工具与参数', async () => {
    const tarPath = await packFixture({
      'capability.json': JSON.stringify({
        tools: [
          {
            name: 'demo_tool',
            description: '演示工具',
            pluginId: 'publish-tools',
            parameters: [{ name: 'x', type: 'string', required: true, description: '参数' }],
          },
        ],
      }),
    });
    const rel = ustarRelPath(tarPath);
    const out = await projectPresetBundle(rel);
    expect(out.toolsManifest).toBe('present');
    expect(out.tools[0]?.parameters).toHaveLength(1);
  });

  it('坏 JSON 时 toolsManifest 为 invalid', async () => {
    const tarPath = await packFixture({ 'capability.json': '{ broken' });
    const rel = ustarRelPath(tarPath);
    const out = await projectPresetBundle(rel);
    expect(out.toolsManifest).toBe('invalid');
    expect(out.tools).toEqual([]);
  });

  it('patch 不可读时 bundle 技能仍可投影', async () => {
    const patchUnreadable = projectPresetPatch('{{');
    expect(patchUnreadable.declaration).toBe('unreadable');
    const tarPath = await packFixture({
      'skills/a/SKILL.md': `---
name: solo
description: 单独
---
内容
`,
    });
    const rel = ustarRelPath(tarPath);
    const bundle = await projectPresetBundle(rel);
    expect(bundle.skills[0]?.name).toBe('solo');
  });

  it('SKILL.md frontmatter 键序、布尔与多行 description 投影为 properties', async () => {
    const multiDesc = '第一行说明\n第二行说明\n';
    const tarPath = await packFixture({
      'skills/rich/SKILL.md': `---
name: trade-approval
description: |
  第一行说明
  第二行说明
user-invocable: false
disable-model-invocation: false
tags:
  - a
  - b
meta:
  level: 1
---
## 正文

| 关键词 | 动作 |
| --- | --- |
| 审核 | 执行 |
`,
    });
    const rel = ustarRelPath(tarPath);
    const out = await projectPresetBundle(rel);
    const skill = out.skills.find((s) => s.name === 'trade-approval');
    expect(skill).toBeDefined();
    expect(skill!.properties.map((p) => p.key)).toEqual([
      'name',
      'description',
      'user-invocable',
      'disable-model-invocation',
      'tags',
      'meta',
    ]);
    expect(skill!.properties.find((p) => p.key === 'user-invocable')?.value).toBe('false');
    expect(skill!.properties.find((p) => p.key === 'disable-model-invocation')?.value).toBe(
      'false',
    );
    expect(skill!.description).toBe(multiDesc);
    expect(skill!.properties.find((p) => p.key === 'description')?.value).toBe(multiDesc);
    expect(skill!.properties.find((p) => p.key === 'tags')?.value).toBe(JSON.stringify(['a', 'b']));
    expect(skill!.properties.find((p) => p.key === 'meta')?.value).toBe(
      JSON.stringify({ level: 1 }),
    );
    expect(skill!.body).not.toMatch(/^---/);
    expect(skill!.body).toContain('| 关键词 | 动作 |');
    expect(skill!.body).toContain('| --- | --- |');
  });
});
