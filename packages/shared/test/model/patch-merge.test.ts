import { describe, expect, it } from 'vitest';
import {
  buildEnterpriseModelSnapshot,
  parseEnterpriseModelSnapshot,
  serializeEnterpriseModelSnapshot,
} from '../../src/model/enterprise-snapshot.js';
import {
  applyModelProfileToCredentials,
  DEEPSEEK_CREDENTIAL_REF,
} from '../../src/model/credentials.js';
import {
  applyModelProfileToPatch,
  renderLlmPiAiUserEntry,
  type ModelProfilePatchInput,
  type PatchProviderInput,
} from '../../src/model/patch.js';
import { STANDARD_HEADER } from '../../src/patch/overlay-writer.js';

const serverAnthropic = (): PatchProviderInput => ({
  providerId: 'anthropic',
  displayName: 'Anthropic',
  protocol: 'anthropic-messages',
  baseUrl: 'https://api.anthropic.com',
  apiKeyEnv: 'ANTHROPIC_API_KEY',
  apiKey: 'sk-ant',
  models: [{ id: 'claude-sonnet', inputTypes: ['text'] }],
});

const serverCustom = (): PatchProviderInput => ({
  providerId: 'my-gw',
  displayName: 'Gateway',
  protocol: 'openai-completions',
  baseUrl: 'https://gw.example/v1',
  apiKeyEnv: 'MY_GW_API_KEY',
  apiKey: 'sk-gw',
  models: [{ id: 'gpt-4o', inputTypes: ['text'] }],
});

const userLocalGw = (): PatchProviderInput => ({
  providerId: 'local-only',
  displayName: 'Local',
  protocol: 'openai-completions',
  baseUrl: 'http://127.0.0.1:11434/v1',
  apiKeyEnv: 'LOCAL_GW_API_KEY',
  models: [{ id: 'llama', inputTypes: ['text'] }],
});

function docFrom(...providers: PatchProviderInput[]): ModelProfilePatchInput {
  const catalog = providers.filter((p) => p.providerId === 'anthropic');
  const custom = providers.filter((p) => p.providerId !== 'anthropic');
  return { catalogProviders: catalog, customProviders: custom };
}

function patchShell(userBody: string): string {
  return `${STANDARD_HEADER.join('\n')}\n${userBody}\n`;
}

describe('企业快照序列化往返', () => {
  it('build → serialize → parse 一致', () => {
    const doc = docFrom(serverAnthropic(), serverCustom());
    const built = buildEnterpriseModelSnapshot(doc);
    const raw = serializeEnterpriseModelSnapshot(built);
    const parsed = parseEnterpriseModelSnapshot(raw);
    expect(parsed).toEqual(built);
  });

  it('无 defaultModelApplied 字段的旧 YAML 解析为 false', () => {
    const legacy = [
      'version: 1',
      'providers:',
      '  anthropic:',
      '    apiKeyEnv: ANTHROPIC_API_KEY',
      '    modelIds:',
      '      - claude',
    ].join('\n');
    expect(parseEnterpriseModelSnapshot(legacy)).toEqual({
      version: 1,
      providers: { anthropic: { apiKeyEnv: 'ANTHROPIC_API_KEY', modelIds: ['claude'] } },
      defaultModelApplied: false,
    });
  });

  it('下发默认模型时 defaultModelApplied 为 true', () => {
    const built = buildEnterpriseModelSnapshot({
      ...docFrom(serverAnthropic()),
      defaultModel: { provider: 'anthropic', model: 'claude', reasoningEffort: 'high' },
    });
    expect(built.defaultModelApplied).toBe(true);
  });
});

describe('§九 合并场景', () => {
  it('自加 provider 在再次下发后保留', () => {
    const snapshot = buildEnterpriseModelSnapshot(docFrom(serverAnthropic()));
    const patch = patchShell(renderLlmPiAiUserEntry([serverAnthropic(), userLocalGw()]));
    const out = applyModelProfileToPatch(
      patch,
      docFrom(serverAnthropic(), serverCustom()),
      snapshot,
    );
    expect(out).toContain('local-only:');
    expect(out).toContain('my-gw:');
    expect(out).toContain('anthropic:');
  });

  it('企业 provider 下自加 model id 保留', () => {
    const snapshot = buildEnterpriseModelSnapshot(docFrom(serverAnthropic()));
    const patch = injectExtraModel(
      patchShell(renderLlmPiAiUserEntry([serverAnthropic()])),
      'anthropic',
      'user-extra-model',
    );
    const serverUpdated: PatchProviderInput = {
      ...serverAnthropic(),
      models: [{ id: 'claude-opus', inputTypes: ['text'] }],
    };
    const out = applyModelProfileToPatch(patch, docFrom(serverUpdated), snapshot);
    expect(out).toContain('claude-opus');
    expect(out).toContain('user-extra-model');
  });

  it('管理员删光企业配置后清理 refs，自加 provider 仍在', () => {
    const snapshot = buildEnterpriseModelSnapshot(docFrom(serverAnthropic(), serverCustom()));
    const patch = patchShell(
      renderLlmPiAiUserEntry([serverAnthropic(), serverCustom(), userLocalGw()]),
    );
    const patchOut = applyModelProfileToPatch(
      patch,
      { catalogProviders: [], customProviders: [] },
      snapshot,
    );
    expect(patchOut).not.toContain('anthropic:');
    expect(patchOut).not.toContain('my-gw:');
    expect(patchOut).toContain('local-only:');

    const creds = [
      'version: 1',
      'records: {}',
      'refs:',
      `  ${DEEPSEEK_CREDENTIAL_REF}: sk-ds`,
      '  ANTHROPIC_API_KEY: sk-a',
      '  MY_GW_API_KEY: sk-g',
      '  LOCAL_GW_API_KEY: sk-l',
      '  ENTERPRISE_KB: kct',
    ].join('\n');
    const credsOut = applyModelProfileToCredentials(
      creds,
      {
        deepseekApiKey: null,
        catalogProviders: [],
        customProviders: [],
      },
      snapshot,
    );
    expect(credsOut).not.toContain('ANTHROPIC_API_KEY');
    expect(credsOut).not.toContain('MY_GW_API_KEY');
    expect(credsOut).not.toContain(DEEPSEEK_CREDENTIAL_REF);
    expect(credsOut).toContain('LOCAL_GW_API_KEY');
    expect(credsOut).toContain('ENTERPRISE_KB');
  });
});

function injectExtraModel(patch: string, providerId: string, modelId: string): string {
  const lines = patch.split('\n');
  const keyLine = `      ${providerId}:`;
  const idx = lines.findIndex((l) => l === keyLine);
  if (idx < 0) return patch;
  let modelsIdx = -1;
  for (let i = idx + 1; i < lines.length; i++) {
    if (lines[i]?.trim() === 'models:') {
      modelsIdx = i;
      break;
    }
    if (/^ {6}[a-z0-9-]+:\s*$/.test(lines[i] ?? '')) break;
  }
  if (modelsIdx < 0) return patch;
  const insert = [
    `          - id: ${modelId}`,
    `            name: ${modelId}`,
    '            input:',
    '              - text',
  ];
  lines.splice(modelsIdx + 1, 0, ...insert);
  return lines.join('\n');
}
