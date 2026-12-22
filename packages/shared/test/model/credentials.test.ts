// 凭据 refs 写入夹具（官方形态见 client-shell credentials-inject 测试）
import { describe, expect, it } from 'vitest';
import { STANDARD_HEADER } from '../../src/patch/overlay-writer.js';
import { renderLlmPiAiUserEntry, type PatchProviderInput } from '../../src/model/patch.js';
import {
  buildEnterpriseModelSnapshot,
  type EnterpriseModelSnapshot,
} from '../../src/model/enterprise-snapshot.js';
import {
  applyModelProfileToCredentials,
  collectLlmPiAiApiKeyEnvs,
  DEEPSEEK_CREDENTIAL_REF,
  type ModelProfileCredentialsInput,
} from '../../src/model/credentials.js';
import type { ModelProfilePatchInput } from '../../src/model/patch.js';

const TRIM_BLOCK_ID = 'trim:v7';

const sampleCatalog = (apiKeyEnv = 'ANTHROPIC_API_KEY'): PatchProviderInput => ({
  providerId: 'anthropic',
  displayName: 'Anthropic',
  protocol: 'anthropic-messages',
  baseUrl: 'https://api.anthropic.com',
  apiKeyEnv,
  models: [{ id: 'claude', inputTypes: ['text'] }],
});

const sampleCustom = (): PatchProviderInput => ({
  providerId: 'my-gw',
  displayName: 'Gateway',
  protocol: 'openai-completions',
  baseUrl: 'https://gw.example/v1',
  apiKeyEnv: 'MY_GATEWAY_API_KEY',
  models: [{ id: 'gpt', inputTypes: ['text'] }],
});

function patchWithUserAndTrim(user: string, trimBody: string): string {
  const parts = [STANDARD_HEADER.join('\n')];
  if (user.trim()) parts.push(user);
  if (trimBody.trim()) parts.push(trimBody);
  return `${parts.filter(Boolean).join('\n\n')}\n`;
}

const enterpriseCreds = () =>
  [
    'version: 1',
    'records: {}',
    'refs:',
    '  ENTERPRISE_KB: kct-fixture',
    '  ENTERPRISE_SUBMIT: est-fixture',
    '  DEEPSEEK_API_KEY: sk-old-ds',
  ].join('\n');

function docFull(): ModelProfileCredentialsInput {
  return {
    deepseekApiKey: 'sk-new-ds',
    catalogProviders: [{ apiKeyEnv: 'ANTHROPIC_API_KEY', apiKey: 'sk-anthropic' }],
    customProviders: [{ apiKeyEnv: 'MY_GATEWAY_API_KEY', apiKey: 'sk-gw' }],
  };
}

describe('collectLlmPiAiApiKeyEnvs', () => {
  it('用户区 llm-pi-ai 收集 apiKeyEnv', () => {
    const patch = patchWithUserAndTrim(renderLlmPiAiUserEntry([sampleCatalog()]), '- id: ui-x\n');
    expect(collectLlmPiAiApiKeyEnvs(patch)).toEqual(['ANTHROPIC_API_KEY']);
  });

  it('扁平 patch 多处 llm-pi-ai 与第二 env 合并去重', () => {
    const trimBody = [
      renderLlmPiAiUserEntry([sampleCatalog('OLD_API_KEY')]),
      renderLlmPiAiUserEntry([sampleCustom()]),
    ].join('\n');
    const patch = patchWithUserAndTrim('', trimBody);
    expect(collectLlmPiAiApiKeyEnvs(patch).sort()).toEqual(
      ['MY_GATEWAY_API_KEY', 'OLD_API_KEY'].sort(),
    );
  });
});

describe('applyModelProfileToCredentials', () => {
  it('全量覆盖：官方与两条提供商密钥更新，企业 ref 原样', () => {
    const patch = patchWithUserAndTrim(
      renderLlmPiAiUserEntry([sampleCatalog(), sampleCustom()]),
      '- id: agent-default-model\n  config:\n    provider: deepseek-official\n',
    );
    const out = applyModelProfileToCredentials(enterpriseCreds(), docFull());
    expect(out).toContain('  ENTERPRISE_KB: kct-fixture');
    expect(out).toContain('  ENTERPRISE_SUBMIT: est-fixture');
    expect(out).toContain(`  ${DEEPSEEK_CREDENTIAL_REF}: sk-new-ds`);
    expect(out).toContain('  ANTHROPIC_API_KEY: sk-anthropic');
    expect(out).toContain('  MY_GATEWAY_API_KEY: sk-gw');
  });

  it('提供商轮换：差集删除 OLD，写入 NEW', () => {
    const credsWithOld =
      'version: 1\nrecords: {}\nrefs:\n  OLD_API_KEY: sk-stale\n  ENTERPRISE_KB: kct-fixture\n';
    const snapshot: EnterpriseModelSnapshot = {
      version: 1,
      providers: {
        legacy: { apiKeyEnv: 'OLD_API_KEY', modelIds: ['claude'] },
      },
    };
    const out = applyModelProfileToCredentials(
      credsWithOld,
      {
        deepseekApiKey: 'sk-new-ds',
        catalogProviders: [{ apiKeyEnv: 'NEW_API_KEY', apiKey: 'sk-new' }],
        customProviders: [],
      },
      snapshot,
    );
    expect(out).not.toContain('OLD_API_KEY');
    expect(out).toContain('  NEW_API_KEY: sk-new');
  });

  it('清空官方密钥：删除 DEEPSEEK_API_KEY，企业键仍在', () => {
    const out = applyModelProfileToCredentials(enterpriseCreds(), {
      deepseekApiKey: null,
      catalogProviders: [{ apiKeyEnv: 'ANTHROPIC_API_KEY', apiKey: 'sk-anthropic' }],
      customProviders: [],
    });
    expect(out).not.toContain(DEEPSEEK_CREDENTIAL_REF);
    expect(out).toContain('  ENTERPRISE_KB: kct-fixture');
    expect(out).toContain('  ENTERPRISE_SUBMIT: est-fixture');
  });

  it('空下发JSON数据：删模型 refs，保留企业键', () => {
    const base = enterpriseCreds();
    const patchInput: ModelProfilePatchInput = {
      catalogProviders: [{ ...sampleCatalog(), apiKey: 'sk-a' }],
      customProviders: [{ ...sampleCustom(), apiKey: 'sk-gw' }],
    };
    const out = applyModelProfileToCredentials(
      base,
      {
        deepseekApiKey: null,
        catalogProviders: [],
        customProviders: [],
      },
      buildEnterpriseModelSnapshot(patchInput),
    );
    expect(out).toContain('  ENTERPRISE_KB: kct-fixture');
    expect(out).not.toContain('ANTHROPIC_API_KEY');
    expect(out).not.toContain('MY_GATEWAY_API_KEY');
    expect(out).not.toContain(DEEPSEEK_CREDENTIAL_REF);
  });

  it('空凭据输入：生成最小结构并写入模型 refs', () => {
    const out = applyModelProfileToCredentials('', {
      deepseekApiKey: 'sk-only',
      catalogProviders: [{ apiKeyEnv: 'ANTHROPIC_API_KEY', apiKey: 'sk-a' }],
      customProviders: [],
    });
    expect(out).toBe(
      'version: 1\nrecords: {}\nrefs:\n  ANTHROPIC_API_KEY: sk-a\n  DEEPSEEK_API_KEY: sk-only\n',
    );
  });

  it('patch 无 llm-pi-ai：非 patch 来源的 ref 不删', () => {
    const creds =
      'version: 1\nrecords: {}\nrefs:\n  ENTERPRISE_KB: kct-fixture\n  LEGACY_LOCAL_KEY: sk-local\n';
    const out = applyModelProfileToCredentials(creds, docFull());
    expect(out).toContain('  ENTERPRISE_KB: kct-fixture');
    expect(out).toContain('  LEGACY_LOCAL_KEY: sk-local');
    expect(out).toContain('  MY_GATEWAY_API_KEY: sk-gw');
  });

  it('密钥含 YAML 特殊字符时加引号且读回为原值', () => {
    const secret = 'sk:frag#note"tail';
    const out = applyModelProfileToCredentials('version: 1\nrecords: {}\nrefs:\n', {
      deepseekApiKey: secret,
      catalogProviders: [{ apiKeyEnv: 'ANTHROPIC_API_KEY', apiKey: secret }],
      customProviders: [],
    });
    expect(out).toContain(`  ${DEEPSEEK_CREDENTIAL_REF}: "${secret.replace(/"/g, '\\"')}"`);
    expect(out).toContain(`  ANTHROPIC_API_KEY: "${secret.replace(/"/g, '\\"')}"`);
    const dsMatch = out.match(new RegExp(`^  ${DEEPSEEK_CREDENTIAL_REF}: (.+)$`, 'm'));
    const antMatch = out.match(/^  ANTHROPIC_API_KEY: (.+)$/m);
    expect(dsMatch).toBeTruthy();
    expect(antMatch).toBeTruthy();
    const parseQuoted = (raw: string) => {
      const t = raw.trim();
      if (t.startsWith('"') && t.endsWith('"')) {
        return t.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
      }
      return t;
    };
    expect(parseQuoted(dsMatch![1]!)).toBe(secret);
    expect(parseQuoted(antMatch![1]!)).toBe(secret);
  });

  it('提供商 apiKey 为 null：删除该 apiKeyEnv 行', () => {
    const creds =
      'version: 1\nrecords: {}\nrefs:\n  ANTHROPIC_API_KEY: sk-stale\n  ENTERPRISE_KB: kct-fixture\n';
    const out = applyModelProfileToCredentials(creds, {
      deepseekApiKey: null,
      catalogProviders: [{ apiKeyEnv: 'ANTHROPIC_API_KEY', apiKey: null }],
      customProviders: [],
    });
    expect(out).not.toContain('ANTHROPIC_API_KEY');
    expect(out).toContain('  ENTERPRISE_KB: kct-fixture');
  });
});
