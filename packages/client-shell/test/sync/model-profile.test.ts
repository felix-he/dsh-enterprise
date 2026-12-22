import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ModelProfileDocument } from '../../src/api.js';
import {
  ENTERPRISE_MODEL_SNAPSHOT_NAME,
  serializeEnterpriseModelSnapshot,
  type EnterpriseModelSnapshot,
} from '@dsh-enterprise/shared';
import { applyModelProfileToHome, trySyncModelProfile } from '../../src/sync/model-profile.js';

const cfg = {
  serverUrl: 'http://127.0.0.1:3999',
  desktopExePath: '/nope/desktop.exe',
  desktopRuntimeJson: '/nope',
};
const session = { token: 't', expiresAt: '2099-01-01T00:00:00.000Z', username: 'u' };

const fullDoc = (): ModelProfileDocument => ({
  deepseekApiKey: 'sk-sync-test',
  catalogProviders: [
    {
      providerId: 'anthropic',
      displayName: 'Anthropic',
      protocol: 'anthropic-messages',
      baseUrl: 'https://api.anthropic.com',
      apiKeyEnv: 'ANTHROPIC_API_KEY',
      apiKey: 'sk-anthropic',
      models: [{ id: 'claude', inputTypes: ['text'] }],
    },
  ],
  customProviders: [
    {
      providerId: 'my-gw',
      displayName: 'GW',
      protocol: 'openai-completions',
      baseUrl: 'https://gw.example/v1',
      apiKeyEnv: 'MY_GW_API_KEY',
      apiKey: 'sk-gw',
      models: [{ id: 'gpt', inputTypes: ['text'] }],
    },
  ],
});

describe('applyModelProfileToHome', () => {
  let homeDir: string;

  afterEach(() => {
    if (homeDir) rmSync(homeDir, { recursive: true, force: true });
  });

  it('成功落盘：用户区 llm-pi-ai、refs 含密钥且 patch 无明文', () => {
    homeDir = mkdtempSync(join(tmpdir(), 'ent-m6-home-'));
    mkdirSync(join(homeDir, 'profiles', 'desktop'), { recursive: true });
    writeFileSync(
      join(homeDir, 'profiles', 'desktop', 'cordis.patch.yml'),
      '# header\n- id: other\n  config: {}\n',
      'utf8',
    );
    applyModelProfileToHome(homeDir, fullDoc());

    const patch = readFileSync(join(homeDir, 'profiles', 'desktop', 'cordis.patch.yml'), 'utf8');
    const creds = readFileSync(join(homeDir, '.credentials.yaml'), 'utf8');

    expect(patch).toContain('- id: llm-pi-ai');
    expect(patch).toContain('anthropic:');
    expect(patch).toContain('my-gw:');
    expect(patch).not.toMatch(/sk-sync-test|sk-anthropic|sk-gw/);

    expect(creds).toContain('DEEPSEEK_API_KEY: sk-sync-test');
    expect(creds).toContain('ANTHROPIC_API_KEY: sk-anthropic');
    expect(creds).toContain('MY_GW_API_KEY: sk-gw');
  });

  it('内容无变化时不重复写盘', () => {
    homeDir = mkdtempSync(join(tmpdir(), 'ent-m6-home-'));
    mkdirSync(join(homeDir, 'profiles', 'desktop'), { recursive: true });
    const doc = fullDoc();
    applyModelProfileToHome(homeDir, doc);
    const patchPath = join(homeDir, 'profiles', 'desktop', 'cordis.patch.yml');
    const credsPath = join(homeDir, '.credentials.yaml');
    const snapshotPath = join(homeDir, ENTERPRISE_MODEL_SNAPSHOT_NAME);
    const patchAfterFirst = readFileSync(patchPath, 'utf8');
    const credsAfterFirst = readFileSync(credsPath, 'utf8');
    const snapshotAfterFirst = readFileSync(snapshotPath, 'utf8');
    applyModelProfileToHome(homeDir, doc);
    expect(readFileSync(patchPath, 'utf8')).toBe(patchAfterFirst);
    expect(readFileSync(credsPath, 'utf8')).toBe(credsAfterFirst);
    expect(readFileSync(snapshotPath, 'utf8')).toBe(snapshotAfterFirst);
  });

  it('默认模型整段写入且文件里只留一份', () => {
    homeDir = mkdtempSync(join(tmpdir(), 'ent-m6-home-'));
    mkdirSync(join(homeDir, 'profiles', 'desktop'), { recursive: true });
    writeFileSync(
      join(homeDir, 'profiles', 'desktop', 'cordis.patch.yml'),
      [
        '- id: agent-default-model',
        '  config:',
        '    provider: old-user',
        '    model: old-model',
        '    reasoningEffort: low',
        '    extra: keep-me-not',
        '- id: agent-default-model',
        '  config:',
        '    provider: in-block',
        '    model: in-block',
        '    reasoningEffort: off',
        '- id: llm-deepseek-account',
        '  disabled: true',
        '',
      ].join('\n'),
      'utf8',
    );

    applyModelProfileToHome(homeDir, {
      ...fullDoc(),
      defaultModel: { provider: 'my-gw', model: 'gpt', reasoningEffort: 'high' },
    });

    const patch = readFileSync(join(homeDir, 'profiles', 'desktop', 'cordis.patch.yml'), 'utf8');
    const hits = patch.match(/^- id: agent-default-model$/gm) ?? [];
    expect(hits).toHaveLength(1);
    expect(patch).not.toContain('old-user');
    expect(patch).not.toContain('in-block');
    expect(patch).not.toContain('extra:');
    expect(patch).toContain('llm-deepseek-account');

    expect(patch).toContain('llm-deepseek-account');
    expect(patch).toContain('provider: my-gw');
    expect(patch).toContain('model: gpt');
    expect(patch).toContain('reasoningEffort: high');
  });

  it('清除默认模型：曾下发时删除 agent-default-model 并更新快照标记', () => {
    homeDir = mkdtempSync(join(tmpdir(), 'ent-m6-home-'));
    mkdirSync(join(homeDir, 'profiles', 'desktop'), { recursive: true });
    writeFileSync(
      join(homeDir, 'profiles', 'desktop', 'cordis.patch.yml'),
      [
        '- id: agent-default-model',
        '  config:',
        '    provider: my-gw',
        '    model: gpt',
        '    reasoningEffort: high',
        '- id: llm-pi-ai',
        '  name: "@deepseek-ai/dsh-llm-pi-ai"',
        '  config:',
        '    providers: {}',
      ].join('\n'),
      'utf8',
    );
    const priorSnapshot: EnterpriseModelSnapshot = {
      version: 1,
      providers: {
        anthropic: { apiKeyEnv: 'ANTHROPIC_API_KEY', modelIds: ['claude'] },
        'my-gw': { apiKeyEnv: 'MY_GW_API_KEY', modelIds: ['gpt'] },
      },
      defaultModelApplied: true,
    };
    writeFileSync(
      join(homeDir, ENTERPRISE_MODEL_SNAPSHOT_NAME),
      serializeEnterpriseModelSnapshot(priorSnapshot),
      'utf8',
    );
    const doc = fullDoc();
    applyModelProfileToHome(homeDir, { ...doc, defaultModel: null });

    const patch = readFileSync(join(homeDir, 'profiles', 'desktop', 'cordis.patch.yml'), 'utf8');
    expect(patch).not.toMatch(/^- id: agent-default-model$/m);
    const snapshotRaw = readFileSync(join(homeDir, ENTERPRISE_MODEL_SNAPSHOT_NAME), 'utf8');
    expect(snapshotRaw).toContain('defaultModelApplied: false');
  });

  it('空下发清除 llm-pi-ai 与 DEEPSEEK_API_KEY', () => {
    homeDir = mkdtempSync(join(tmpdir(), 'ent-m6-home-'));
    mkdirSync(join(homeDir, 'profiles', 'desktop'), { recursive: true });
    writeFileSync(
      join(homeDir, 'profiles', 'desktop', 'cordis.patch.yml'),
      '- id: llm-pi-ai\n  name: x\n',
      'utf8',
    );
    writeFileSync(
      join(homeDir, '.credentials.yaml'),
      ['version: 1', 'records: {}', 'refs:', '  DEEPSEEK_API_KEY: sk-old'].join('\n'),
      'utf8',
    );

    applyModelProfileToHome(homeDir, {
      deepseekApiKey: null,
      catalogProviders: [],
      customProviders: [],
    });

    const patch = readFileSync(join(homeDir, 'profiles', 'desktop', 'cordis.patch.yml'), 'utf8');
    const creds = readFileSync(join(homeDir, '.credentials.yaml'), 'utf8');
    expect(patch).not.toContain('llm-pi-ai');
    expect(creds).not.toContain('DEEPSEEK_API_KEY:');
  });
});

describe('trySyncModelProfile', () => {
  let homeDir: string;

  afterEach(() => {
    vi.restoreAllMocks();
    if (homeDir) rmSync(homeDir, { recursive: true, force: true });
  });

  it('接口失败时文件不变且不抛错', async () => {
    homeDir = mkdtempSync(join(tmpdir(), 'ent-m6-home-'));
    mkdirSync(join(homeDir, 'profiles', 'desktop'), { recursive: true });
    const patchPath = join(homeDir, 'profiles', 'desktop', 'cordis.patch.yml');
    const credsPath = join(homeDir, '.credentials.yaml');
    writeFileSync(patchPath, 'unchanged-patch\n', 'utf8');
    writeFileSync(credsPath, 'unchanged-creds\n', 'utf8');

    const api = await import('../../src/api.js');
    vi.spyOn(api, 'fetchModelProfile').mockRejectedValue(new Error('network'));

    const result = await trySyncModelProfile(cfg, session, homeDir);
    expect(result).toEqual({ ok: false });
    expect(readFileSync(patchPath, 'utf8')).toBe('unchanged-patch\n');
    expect(readFileSync(credsPath, 'utf8')).toBe('unchanged-creds\n');
  });
});
