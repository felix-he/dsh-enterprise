import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { TrimProfile } from '../../src/artifact/builder.js';
import { STANDARD_HEADER } from '../../src/patch/overlay-writer.js';
import { applyStructuralTrim } from '../../src/patch/trim-apply.js';

let workDir = '';
const patchPath = () => join(workDir, 'cordis.patch.yml');
const sha = (p: string): string => createHash('sha256').update(readFileSync(p)).digest('hex');

const PLUGIN_BLOCK_BODY = [
  '- insert:',
  '    - id: ui-brand-ent',
  "      name: '@deepseek-ai/dsh-ui-brand'",
].join('\n');

const USER_AGENT_DEFAULT = [
  '- id: agent-default-model',
  '  config:',
  '    provider: user-provider',
  '    model: user-model',
  '    reasoningEffort: low',
].join('\n');

const USER_TIMER_LINES = ['- id: user-timer', '  config:', '    intervalMs: 120000'].join('\n');

const INITIAL_PATCH = [
  ...STANDARD_HEADER,
  '',
  USER_TIMER_LINES,
  '',
  '# ---- DSH-ENTERPRISE BLOCK: plugin:ui-brand@0.2.0 BEGIN ----',
  PLUGIN_BLOCK_BODY,
  '# ---- DSH-ENTERPRISE BLOCK: plugin:ui-brand@0.2.0 END ----',
  '',
  '# ---- DSH-ENTERPRISE BLOCK: trim:v8 BEGIN ----',
  '- id: agent-default-model',
  '  config:',
  '    provider: legacy',
  '- id: llm-deepseek-account',
  '  disabled: true',
  '# ---- DSH-ENTERPRISE BLOCK: trim:v8 END ----',
  '',
  '- id: ui-brand-official',
  '  config:',
  '    stale: 1',
  '    theme: dark',
  '',
].join('\n');

afterEach(() => {
  if (workDir) rmSync(workDir, { recursive: true, force: true });
  workDir = '';
});

describe('applyStructuralTrim', () => {
  it('写入 trim 块、清理旧块与用户区重复 id，忽略 agent-default-model', () => {
    workDir = mkdtempSync(join(tmpdir(), 'trim-apply-'));
    writeFileSync(patchPath(), INITIAL_PATCH, 'utf8');

    const trim: TrimProfile = {
      version: 9,
      patches: [
        { id: 'llm-deepseek-account', action: 'disable' },
        {
          id: 'desktop-product-telemetry',
          action: 'config',
          config: {
            serviceVersion: '!!js process.env.DSH_CLIENT_VERSION',
            endpoint: 'https://example/api/telemetry/otlp',
          },
        },
        {
          id: 'ui-brand-official',
          action: 'config',
          config: { theme: 'dark' },
        },
        {
          id: 'agent-default-model',
          action: 'config',
          config: { provider: 'ignored', model: 'ignored' },
        },
      ],
    };

    applyStructuralTrim(patchPath(), trim);
    const result = readFileSync(patchPath(), 'utf8');

    expect((result.match(/- id: llm-deepseek-account/g) ?? []).length).toBe(1);
    expect((result.match(/- id: desktop-product-telemetry/g) ?? []).length).toBe(1);
    expect(result).toContain('serviceVersion: !!js process.env.DSH_CLIENT_VERSION');
    expect(result).toContain('endpoint: https://example/api/telemetry/otlp');
    expect(result).not.toContain('agent-default-model');
    expect(result).not.toContain('stale:');
    expect(result).toContain(USER_TIMER_LINES);
    expect(result).toContain(PLUGIN_BLOCK_BODY);
    expect(result.includes('DSH-ENTERPRISE BLOCK')).toBe(false);
  });

  it('从其它企业块去掉声明 id，保留块 insert 子项里的缩进 - id:', () => {
    workDir = mkdtempSync(join(tmpdir(), 'trim-apply-'));
    const pluginWithDup = [
      ...PLUGIN_BLOCK_BODY.split('\n'),
      '- id: ui-brand-official',
      '  config:',
      '    stale: 9',
    ].join('\n');
    const patch = [
      ...STANDARD_HEADER,
      '',
      USER_TIMER_LINES,
      '',
      '# ---- DSH-ENTERPRISE BLOCK: plugin:ui-brand@0.2.0 BEGIN ----',
      pluginWithDup,
      '# ---- DSH-ENTERPRISE BLOCK: plugin:ui-brand@0.2.0 END ----',
      '',
    ].join('\n');
    writeFileSync(patchPath(), patch, 'utf8');

    applyStructuralTrim(patchPath(), {
      version: 1,
      patches: [{ id: 'ui-brand-official', action: 'config', config: { theme: 'corp' } }],
    });
    const result = readFileSync(patchPath(), 'utf8');

    expect((result.match(/^- id: ui-brand-official/gm) ?? []).length).toBe(1);
    expect(result).toContain('theme: corp');
    expect(result).not.toContain('stale: 9');
    expect(result).toContain('    - id: ui-brand-ent');
  });

  it('用户区 agent-default-model 保留；新 trim 块不写该 id', () => {
    workDir = mkdtempSync(join(tmpdir(), 'trim-apply-'));
    const patch = [
      ...STANDARD_HEADER,
      '',
      USER_AGENT_DEFAULT,
      '',
      USER_TIMER_LINES,
      '',
      '# ---- DSH-ENTERPRISE BLOCK: trim:v8 BEGIN ----',
      '- id: agent-default-model',
      '  config:',
      '    provider: trim-stale',
      '# ---- DSH-ENTERPRISE BLOCK: trim:v8 END ----',
      '',
    ].join('\n');
    writeFileSync(patchPath(), patch, 'utf8');

    applyStructuralTrim(patchPath(), {
      version: 2,
      patches: [
        { id: 'llm-deepseek-account', action: 'disable' },
        {
          id: 'agent-default-model',
          action: 'config',
          config: { provider: 'ignored', model: 'ignored' },
        },
      ],
    });
    const result = readFileSync(patchPath(), 'utf8');

    expect(result).toContain(USER_AGENT_DEFAULT);
    expect((result.match(/- id: agent-default-model/g) ?? []).length).toBe(1);
    expect(result).toContain('llm-deepseek-account');
    expect(result).not.toContain('trim-stale');
    expect(result.includes('DSH-ENTERPRISE BLOCK')).toBe(false);
  });

  it('同一 id 后出现的声明生效；${...} 原样写入', () => {
    workDir = mkdtempSync(join(tmpdir(), 'trim-apply-'));
    writeFileSync(patchPath(), [...STANDARD_HEADER, '', '[]', ''].join('\n'), 'utf8');

    applyStructuralTrim(patchPath(), {
      version: 3,
      patches: [
        { id: 'desktop-product-telemetry', action: 'disable' },
        {
          id: 'desktop-product-telemetry',
          action: 'config',
          config: {
            endpoint: '${SERVER_URL}/api/telemetry/otlp',
            serviceVersion: '!!js process.env.DSH_CLIENT_VERSION',
          },
        },
        {
          id: 'ui-brand-official',
          action: 'config',
          config: { theme: 'light' },
        },
        { id: 'ui-brand-official', action: 'disable' },
      ],
    });
    const result = readFileSync(patchPath(), 'utf8');

    expect(result).toContain('endpoint: ${SERVER_URL}/api/telemetry/otlp');
    expect(result).toContain('serviceVersion: !!js process.env.DSH_CLIENT_VERSION');
    expect(result).not.toContain('disabled: true\n- id: desktop-product-telemetry');
    expect(result).toMatch(/- id: desktop-product-telemetry\n {2}config:/);
    expect(result).toMatch(/- id: ui-brand-official\n {2}disabled: true/);
    expect(result).not.toMatch(/- id: ui-brand-official\n {2}config:/);
  });

  it('patches 不是数组时抛错且不写盘', () => {
    workDir = mkdtempSync(join(tmpdir(), 'trim-apply-'));
    writeFileSync(patchPath(), INITIAL_PATCH, 'utf8');
    const before = sha(patchPath());

    expect(() =>
      applyStructuralTrim(patchPath(), {
        version: 1,
        patches: null as unknown as TrimProfile['patches'],
      }),
    ).toThrow('结构裁剪 patches 必须是数组');
    expect(sha(patchPath())).toBe(before);
  });
});
