import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { applyEnterpriseDesktopPatch } from '../../src/patch/apply-enterprise-patch.js';
import type { TrimProfile } from '../../src/artifact/builder.js';
import { suiteInsertDeclFromPluginDir } from '../../src/patch/patch-entry.js';

let workDir = '';
const patchPath = () => join(workDir, 'cordis.patch.yml');

afterEach(() => {
  if (workDir) rmSync(workDir, { recursive: true, force: true });
  workDir = '';
});

describe('applyEnterpriseDesktopPatch', () => {
  it('遗留标记块扁平化且无 DSH-ENTERPRISE BLOCK', () => {
    workDir = mkdtempSync(join(tmpdir(), 'ent-patch-'));
    writeFileSync(
      patchPath(),
      [
        '# Your patch layer for this dsh profile, applied after every bundle layer:',
        '- id: user-timer',
        '  disabled: true',
        '# ---- DSH-ENTERPRISE BLOCK: trim:v8 BEGIN ----',
        '- id: stale',
        '  disabled: true',
        '# ---- DSH-ENTERPRISE BLOCK: trim:v8 END ----',
      ].join('\n') + '\n',
      'utf8',
    );
    const trim: TrimProfile = {
      version: 9,
      patches: [{ id: 'llm-deepseek-account', action: 'disable' }],
    };
    applyEnterpriseDesktopPatch(patchPath(), { trim, suiteInserts: [] });
    const raw = readFileSync(patchPath(), 'utf8');
    expect(raw.includes('DSH-ENTERPRISE BLOCK')).toBe(false);
    expect(raw.includes('user-timer')).toBe(true);
    expect(raw.includes('stale')).toBe(false);
    expect((raw.match(/- id: llm-deepseek-account/g) ?? []).length).toBe(1);
  });

  it('不触碰企业登记表外的 id（mnemon）', () => {
    workDir = mkdtempSync(join(tmpdir(), 'ent-patch-'));
    writeFileSync(
      patchPath(),
      [
        '- id: mnemon',
        '  name: dsh-mnemon',
        '  config:',
        '    writeEnabled: true',
        '- id: llm-deepseek-account',
        '  config:',
        '    stale: 1',
      ].join('\n') + '\n',
      'utf8',
    );
    const trim: TrimProfile = {
      version: 9,
      patches: [{ id: 'llm-deepseek-account', action: 'disable' }],
    };
    applyEnterpriseDesktopPatch(patchPath(), { trim, suiteInserts: [] });
    const raw = readFileSync(patchPath(), 'utf8');
    expect(raw).toContain('mnemon');
    expect(raw).toContain('disabled: true');
    expect(raw).not.toContain('stale: 1');
  });

  it('遗留 trim 内 agent-default-model 不覆盖用户区同名条目', () => {
    workDir = mkdtempSync(join(tmpdir(), 'ent-patch-'));
    const userAgent = [
      '- id: agent-default-model',
      '  config:',
      '    provider: user-provider',
      '    model: user-model',
      '    reasoningEffort: low',
    ];
    writeFileSync(
      patchPath(),
      [
        ...userAgent,
        '# ---- DSH-ENTERPRISE BLOCK: trim:v8 BEGIN ----',
        '- id: agent-default-model',
        '  config:',
        '    provider: trim-stale',
        '# ---- DSH-ENTERPRISE BLOCK: trim:v8 END ----',
      ].join('\n') + '\n',
      'utf8',
    );
    applyEnterpriseDesktopPatch(patchPath(), {
      trim: { version: 9, patches: [{ id: 'llm-deepseek-account', action: 'disable' }] },
      suiteInserts: [],
    });
    const raw = readFileSync(patchPath(), 'utf8');
    expect(raw).toContain('provider: user-provider');
    expect(raw).not.toContain('trim-stale');
    expect((raw.match(/- id: agent-default-model/g) ?? []).length).toBe(1);
  });

  it('suite insert 子 id 全文唯一', () => {
    workDir = mkdtempSync(join(tmpdir(), 'ent-patch-'));
    writeFileSync(patchPath(), '- id: user\n  disabled: true\n', 'utf8');
    const decl = suiteInsertDeclFromPluginDir('ui-brand', '0.2.0');
    applyEnterpriseDesktopPatch(patchPath(), {
      trim: { version: 1, patches: [] },
      suiteInserts: [decl],
    });
    const raw = readFileSync(patchPath(), 'utf8');
    expect((raw.match(/ui-brand-ent/g) ?? []).length).toBe(1);
    expect(raw).toContain('@local/ui-brand');
  });
});
