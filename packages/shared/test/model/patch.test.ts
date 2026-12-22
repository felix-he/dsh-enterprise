// 用户区 llm-pi-ai patch 写入夹具（官方形态见本机金样 cordis.patch.yml）
import { describe, expect, it } from 'vitest';
import { STANDARD_HEADER } from '../../src/patch/overlay-writer.js';
import {
  applyModelProfileToPatch,
  removePatchEntryById,
  renderAgentDefaultModelEntry,
  renderLlmPiAiUserEntry,
  type ModelProfilePatchInput,
  type PatchProviderInput,
} from '../../src/model/patch.js';
import type { EnterpriseModelSnapshot } from '../../src/model/enterprise-snapshot.js';

const AGENT_DEFAULT_SNIPPET = `- id: agent-default-model
  config:
    provider: deepseek-official
    model: deepseek-flash
    reasoningEffort: high`;

const TRIM_BLOCK_BODY = [
  '- id: llm-deepseek-account',
  '  disabled: true',
  AGENT_DEFAULT_SNIPPET,
  '- id: ui-settings-account',
  '  disabled: true',
].join('\n');

const PATCH_HEADER = STANDARD_HEADER.join('\n');

function patchWithFlat(user: string, extraBody: string, more?: string): string {
  const parts = [PATCH_HEADER];
  if (user.trim()) parts.push(user);
  if (extraBody.trim()) parts.push(extraBody);
  if (more?.trim()) parts.push(more);
  return parts.filter(Boolean).join('\n\n') + '\n';
}

const EMPTY_PATCH = `${PATCH_HEADER}\n[]\n`;

const sampleCatalog = (): PatchProviderInput => ({
  providerId: 'anthropic',
  displayName: 'Anthropic',
  protocol: 'anthropic-messages',
  baseUrl: 'https://api.anthropic.com',
  apiKeyEnv: 'ANTHROPIC_API_KEY',
  apiKey: 'sk-secret-catalog',
  models: [
    {
      id: 'claude-sonnet',
      displayName: 'Claude Sonnet',
      contextWindow: 200000,
      maxOutput: 8192,
      inputTypes: ['text'],
    },
  ],
});

const sampleCustom = (): PatchProviderInput => ({
  providerId: 'my-gateway',
  displayName: 'My Gateway',
  protocol: 'openai-completions',
  baseUrl: 'https://gw.example.com/v1',
  apiKeyEnv: 'MY_GATEWAY_API_KEY',
  apiKey: 'sk-secret-custom',
  models: [
    {
      id: 'gpt-4o',
      inputTypes: ['text', 'image'],
      reasoningEfforts: [
        { level: 'off' },
        { level: 'low', sendValue: 'low' },
        { level: 'high', sendValue: 'high' },
      ],
    },
  ],
});

const docWithProviders = (): ModelProfilePatchInput => ({
  catalogProviders: [sampleCatalog()],
  customProviders: [sampleCustom()],
});

function countSubstring(hay: string, needle: string): number {
  return hay.split(needle).length - 1;
}

function bodyWithoutHeader(raw: string): string {
  return raw.replace(PATCH_HEADER, '').trim();
}

describe('removePatchEntryById', () => {
  it('块内误放条目后须保留 - insert:', () => {
    const lines = ['- id: llm-pi-ai', '  name: bad', '- insert:', '    - id: ui-brand-ent'];
    expect(removePatchEntryById(lines, 'llm-pi-ai')).toEqual([
      '- insert:',
      '    - id: ui-brand-ent',
    ]);
  });

  it('仅删目标顶层条目', () => {
    const lines = [
      '- id: timer',
      '  disabled: true',
      '- id: llm-pi-ai',
      '  name: x',
      '  config: {}',
      '- id: ui-theme',
      '  disabled: false',
    ];
    expect(removePatchEntryById(lines, 'llm-pi-ai')).toEqual([
      '- id: timer',
      '  disabled: true',
      '- id: ui-theme',
      '  disabled: false',
    ]);
  });
});

describe('applyModelProfileToPatch', () => {
  it('空 patch + 含 catalog/custom：用户区单条 llm-pi-ai，无 apiKey', () => {
    const out = applyModelProfileToPatch(EMPTY_PATCH, docWithProviders());
    const user = bodyWithoutHeader(out);
    expect(user.includes('- id: llm-pi-ai')).toBe(true);
    expect(countSubstring(out, '- id: llm-pi-ai')).toBe(1);
    expect(out).toContain('name: "@deepseek-ai/dsh-llm-pi-ai"');
    expect(out).toContain('anthropic:');
    expect(out).toContain('api: anthropic-messages');
    expect(out).toContain('baseURL: "https://api.anthropic.com"');
    expect(out).toContain('my-gateway:');
    expect(out).toContain('maxTokens: 8192');
    expect(out).not.toContain('sk-secret-catalog');
    expect(out).not.toContain('sk-secret-custom');
    expect(out).not.toContain('apiKey:');
  });

  it('用户区已有 llm-pi-ai 时整表替换', () => {
    const old = renderLlmPiAiUserEntry([
      {
        providerId: 'old-prov',
        displayName: 'Old',
        protocol: 'openai-completions',
        baseUrl: 'https://old.example',
        apiKeyEnv: 'OLD_API_KEY',
        models: [{ id: 'old-model', inputTypes: ['text'] }],
      },
    ]);
    const patch = patchWithFlat(old, TRIM_BLOCK_BODY);
    const out = applyModelProfileToPatch(patch, docWithProviders());
    expect(out).not.toContain('old-prov:');
    expect(out).toContain('anthropic:');
    expect(countSubstring(out, '- id: llm-pi-ai')).toBe(1);
  });

  it('保留用户区其它条目', () => {
    const user = ['- id: ui-theme', '  config:', '    preference: light'].join('\n');
    const patch = patchWithFlat(user, TRIM_BLOCK_BODY);
    const out = applyModelProfileToPatch(patch, {
      catalogProviders: [sampleCatalog()],
      customProviders: [],
    });
    expect(out).toContain('- id: ui-theme');
    expect(out).toContain('preference: light');
  });

  it('重复位置的 llm-pi-ai 移除后只留一条', () => {
    const misplaced = [
      TRIM_BLOCK_BODY,
      '- id: llm-pi-ai',
      '  name: "@deepseek-ai/dsh-llm-pi-ai"',
      '  config:',
      '    providers: {}',
    ].join('\n');
    const patch = patchWithFlat('', misplaced);
    const out = applyModelProfileToPatch(patch, {
      catalogProviders: [sampleCatalog()],
      customProviders: [],
    });
    expect(countSubstring(out, '- id: llm-pi-ai')).toBe(1);
    expect(out).toContain('anthropic:');
    expect(out).toContain('- id: agent-default-model');
  });

  it('insert 段邻近误放 llm-pi-ai 移除', () => {
    const pluginFlat = [
      '- id: llm-pi-ai',
      '  name: bad',
      '- insert:',
      '    - id: ui-brand-ent',
    ].join('\n');
    const patch = patchWithFlat('', TRIM_BLOCK_BODY, pluginFlat);
    const out = applyModelProfileToPatch(patch, {
      catalogProviders: [sampleCatalog()],
      customProviders: [],
    });
    expect(out).toContain('ui-brand-ent');
    expect(countSubstring(out, '- id: llm-pi-ai')).toBe(1);
  });

  it('空下发JSON数据删除用户区 llm-pi-ai', () => {
    const patch = patchWithFlat(renderLlmPiAiUserEntry([sampleCatalog()]), TRIM_BLOCK_BODY);
    const out = applyModelProfileToPatch(patch, { catalogProviders: [], customProviders: [] });
    expect(bodyWithoutHeader(out)).not.toContain('- id: llm-pi-ai');
    expect(countSubstring(out, '- id: llm-pi-ai')).toBe(0);
  });

  it('无 defaultModel 且快照未标记下发时保留 agent-default-model', () => {
    const patch = patchWithFlat(AGENT_DEFAULT_SNIPPET, TRIM_BLOCK_BODY);
    const out = applyModelProfileToPatch(
      patch,
      { catalogProviders: [sampleCatalog()], customProviders: [] },
      { version: 1, providers: {}, defaultModelApplied: false },
    );
    expect(out).toContain('- id: agent-default-model');
    expect(out).toContain('provider: deepseek-official');
  });

  it('无 defaultModel 且缺省快照标记时保留 agent-default-model', () => {
    const patch = patchWithFlat(AGENT_DEFAULT_SNIPPET, TRIM_BLOCK_BODY);
    const out = applyModelProfileToPatch(patch, {
      catalogProviders: [sampleCatalog()],
      customProviders: [],
    });
    expect(out).toContain('- id: agent-default-model');
  });

  it('无 defaultModel 且曾下发时删除 agent-default-model', () => {
    const patch = patchWithFlat(AGENT_DEFAULT_SNIPPET, TRIM_BLOCK_BODY);
    const snapshot: EnterpriseModelSnapshot = {
      version: 1,
      providers: { 'my-gw': { apiKeyEnv: 'MY_GW', modelIds: ['gpt'] } },
      defaultModelApplied: true,
    };
    const out = applyModelProfileToPatch(
      patch,
      { catalogProviders: [sampleCatalog()], customProviders: [] },
      snapshot,
    );
    expect(out).not.toMatch(/^- id: agent-default-model$/m);
  });

  it('有 defaultModel 时整段替换 agent-default-model', () => {
    const patch = patchWithFlat(AGENT_DEFAULT_SNIPPET, TRIM_BLOCK_BODY);
    const out = applyModelProfileToPatch(patch, {
      catalogProviders: [sampleCatalog()],
      customProviders: [],
      defaultModel: { provider: 'my-gw', model: 'gpt-4o', reasoningEffort: 'high' },
    });
    expect((out.match(/^- id: agent-default-model$/gm) ?? []).length).toBe(1);
    expect(out).not.toContain('deepseek-official');
    expect(out).toContain(
      renderAgentDefaultModelEntry({
        provider: 'my-gw',
        model: 'gpt-4o',
        reasoningEffort: 'high',
      }).split('\n')[2]!,
    );
  });

  it('推理等级映射为官方 map；无推理时不写 reasoningEfforts', () => {
    const onlyCatalog = applyModelProfileToPatch(EMPTY_PATCH, {
      catalogProviders: [sampleCatalog()],
      customProviders: [],
    });
    expect(onlyCatalog).not.toContain('reasoningEfforts:');

    const withReasoning = applyModelProfileToPatch(EMPTY_PATCH, {
      catalogProviders: [],
      customProviders: [sampleCustom()],
    });
    expect(withReasoning).toContain('reasoningEfforts:');
    expect(withReasoning).toContain('off: null');
    expect(withReasoning).toContain('low: low');
    expect(withReasoning).toContain('input:');
    expect(withReasoning).toContain('- text');
    expect(withReasoning).toContain('- image');
  });
});

describe('renderLlmPiAiUserEntry', () => {
  it('模型缺省 inputTypes 落盘为 text', () => {
    const yaml = renderLlmPiAiUserEntry([
      {
        providerId: 'p1',
        displayName: 'P1',
        protocol: 'openai-completions',
        baseUrl: 'https://a.example/v1',
        apiKeyEnv: 'P1_API_KEY',
        models: [{ id: 'm1' }],
      },
    ]);
    expect(yaml).toContain('input:');
    expect(yaml).toContain('- text');
  });
});
