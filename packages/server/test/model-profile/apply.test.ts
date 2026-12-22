import { describe, expect, it } from 'vitest';
import {
  applyDeepseekKey,
  applyProviderDelete,
  applyProviderUpsert,
  assembleProfile,
  deriveApiKeyEnv,
  emptySnapshot,
  MODEL_PROFILE_ERRORS,
  sortProvidersByCreatedAt,
  validateDefaultModel,
} from '../../src/model-profile/apply.js';
import type { InputType, ModelSnapshot, SavedProviderRow } from '../../src/model-profile/types.js';

const ctx = { catalogProviderIds: ['anthropic', 'openai'] };

function stubSaved(
  row: Pick<SavedProviderRow, 'providerId' | 'kind'> &
    Partial<Omit<SavedProviderRow, 'providerId' | 'kind'>>,
): SavedProviderRow {
  const { providerId, kind, ...rest } = row;
  return {
    id: rest.id ?? 'a0000000-0000-7000-8000-000000000001',
    createdAt: rest.createdAt ?? new Date('2024-01-01T00:00:00.000Z'),
    providerId,
    kind,
    displayName: rest.displayName ?? providerId,
    protocol: rest.protocol ?? 'openai-completions',
    baseUrl: rest.baseUrl ?? 'https://example.com',
    apiKeyEnv: rest.apiKeyEnv ?? `${providerId.toUpperCase()}_API_KEY`,
    apiKey: rest.apiKey ?? null,
    models: rest.models ?? [{ id: 'm1', inputTypes: ['text'] }],
    ...(rest.reasoningEfforts !== undefined ? { reasoningEfforts: rest.reasoningEfforts } : {}),
  };
}

const catalogBody = () => ({
  kind: 'catalog' as const,
  providerId: 'anthropic',
  displayName: 'Anthropic',
  protocol: 'anthropic-messages' as const,
  baseUrl: 'https://api.anthropic.com',
  models: [{ id: 'claude-sonnet', inputTypes: ['text'] as InputType[] }],
  apiKey: 'sk-ant',
});

const customBody = () => ({
  kind: 'custom' as const,
  providerId: 'my-gateway',
  displayName: 'My Gateway',
  baseUrl: 'https://gw.example.com/v1',
  protocol: 'openai-completions' as const,
  models: [
    {
      id: 'gpt-4o',
      inputTypes: ['text'] as InputType[],
      reasoningEfforts: [{ level: 'high', sendValue: 'high' }],
    },
  ],
  apiKey: 'sk-gw',
});

describe('deriveApiKeyEnv', () => {
  it('连字符转下划线并大写', () => {
    expect(deriveApiKeyEnv('moonshot-ai')).toBe('MOONSHOT_AI_API_KEY');
  });
});

describe('assembleProfile', () => {
  it('按 kind 拆入两个下发数组', () => {
    const snap: ModelSnapshot = {
      deepseekApiKey: 'sk-ds',
      providers: [
        stubSaved({
          kind: 'catalog',
          providerId: 'anthropic',
          displayName: 'Anthropic',
          protocol: 'anthropic-messages',
          baseUrl: 'https://api.anthropic.com',
          apiKeyEnv: 'ANTHROPIC_API_KEY',
          apiKey: 'sk-ant',
          createdAt: new Date('2024-02-01T00:00:00.000Z'),
          id: 'b0000000-0000-7000-8000-000000000002',
          models: [{ id: 'm1', inputTypes: ['text'] }],
        }),
        stubSaved({
          kind: 'custom',
          providerId: 'my-gateway',
          displayName: 'My Gateway',
          protocol: 'openai-completions',
          baseUrl: 'https://gw.example.com/v1',
          apiKeyEnv: 'MY_GATEWAY_API_KEY',
          apiKey: 'sk-gw',
          createdAt: new Date('2024-01-01T00:00:00.000Z'),
          id: 'c0000000-0000-7000-8000-000000000003',
          models: [
            {
              id: 'gpt-4o',
              inputTypes: ['text'],
              reasoningEfforts: [{ level: 'high', sendValue: 'high' }],
            },
          ],
        }),
      ],
    };
    const doc = assembleProfile(snap);
    expect(doc.deepseekApiKey).toBe('sk-ds');
    expect(doc.catalogProviders).toHaveLength(1);
    expect(doc.customProviders).toHaveLength(1);
    expect(doc.catalogProviders[0]?.providerId).toBe('anthropic');
    expect(doc.customProviders[0]?.models[0]?.reasoningEfforts).toEqual([
      { level: 'high', sendValue: 'high' },
    ]);
    expect(doc.customProviders[0]?.models[0]?.id).toBe('gpt-4o');
    expect(doc.customProviders[0]?.providerId).toBe('my-gateway');
    expect(doc.catalogProviders[0]?.providerId).toBe('anthropic');
  });
});

describe('sortProvidersByCreatedAt', () => {
  it('下发按创建升序；列表倒序与 providerId 无关', () => {
    const rows = [
      stubSaved({
        kind: 'custom',
        providerId: 'zzz',
        createdAt: new Date('2020-01-01T00:00:00.000Z'),
        id: '1',
      }),
      stubSaved({
        kind: 'custom',
        providerId: 'aaa',
        createdAt: new Date('2021-01-01T00:00:00.000Z'),
        id: '2',
      }),
    ];
    expect(sortProvidersByCreatedAt(rows, 'asc').map((p) => p.providerId)).toEqual(['zzz', 'aaa']);
    expect(sortProvidersByCreatedAt(rows, 'desc').map((p) => p.providerId)).toEqual(['aaa', 'zzz']);
    const doc = assembleProfile({ deepseekApiKey: null, providers: rows });
    expect(doc.customProviders.map((p) => p.providerId)).toEqual(['zzz', 'aaa']);
  });
});

describe('applyDeepseekKey', () => {
  it('留空保留旧密钥', () => {
    const base = { ...emptySnapshot(), deepseekApiKey: 'sk-old' };
    const r = applyDeepseekKey(base, {});
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.snapshot.deepseekApiKey).toBe('sk-old');
  });

  it('显式清除', () => {
    const base = { ...emptySnapshot(), deepseekApiKey: 'sk-ds' };
    const r = applyDeepseekKey(base, { clearDeepseekApiKey: true });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.snapshot.deepseekApiKey).toBeNull();
  });
});

describe('applyProviderUpsert', () => {
  it('两种 kind 写入且组装一致', () => {
    let snap = emptySnapshot();
    const c1 = applyProviderUpsert(snap, catalogBody(), ctx);
    expect(c1.ok).toBe(true);
    if (!c1.ok) return;
    snap = c1.snapshot;
    const c2 = applyProviderUpsert(snap, customBody(), ctx);
    expect(c2.ok).toBe(true);
    if (!c2.ok) return;
    const doc = assembleProfile(c2.snapshot);
    expect(doc.catalogProviders[0]?.apiKey).toBe('sk-ant');
    expect(doc.customProviders[0]?.apiKeyEnv).toBe('MY_GATEWAY_API_KEY');
  });

  it('留空保留提供商密钥', () => {
    let r = applyProviderUpsert(emptySnapshot(), { ...customBody(), apiKey: 'sk-1' }, ctx);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    r = applyProviderUpsert(r.snapshot, { ...customBody(), apiKey: undefined }, ctx);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.snapshot.providers[0]?.apiKey).toBe('sk-1');
  });

  it('同一 providerId 再次保存 apiKeyEnv 不变', () => {
    let r = applyProviderUpsert(emptySnapshot(), customBody(), ctx);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const env = r.snapshot.providers[0]!.apiKeyEnv;
    r = applyProviderUpsert(
      r.snapshot,
      { ...customBody(), displayName: 'Renamed', apiKey: 'sk-2' },
      ctx,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.snapshot.providers[0]?.apiKeyEnv).toBe(env);
    expect(r.snapshot.providers[0]?.apiKey).toBe('sk-2');
  });

  it('catalog 允许模型级 reasoningEfforts', () => {
    const r = applyProviderUpsert(
      emptySnapshot(),
      {
        ...catalogBody(),
        models: [
          {
            id: 'claude-sonnet',
            inputTypes: ['text'],
            reasoningEfforts: [{ level: 'medium', sendValue: 'medium' }],
          },
        ],
      },
      ctx,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.snapshot.providers[0]?.models[0]?.reasoningEfforts).toHaveLength(1);
  });

  it('兼容提供商级 reasoningEfforts 落入各模型', () => {
    const r = applyProviderUpsert(
      emptySnapshot(),
      {
        ...catalogBody(),
        reasoningEfforts: [{ level: 'medium', sendValue: 'medium' }],
      },
      ctx,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.snapshot.providers[0]?.models[0]?.reasoningEfforts?.[0]?.level).toBe('medium');
    expect(r.snapshot.providers[0]?.reasoningEfforts).toBeUndefined();
  });

  it('models 为空拒绝', () => {
    expect(applyProviderUpsert(emptySnapshot(), { ...catalogBody(), models: [] }, ctx)).toEqual({
      ok: false,
      error: MODEL_PROFILE_ERRORS.modelRequired,
    });
  });

  it('inputTypes 非法拒绝', () => {
    expect(
      applyProviderUpsert(
        emptySnapshot(),
        {
          ...catalogBody(),
          models: [{ id: 'm', inputTypes: [] }],
        },
        ctx,
      ),
    ).toEqual({ ok: false, error: MODEL_PROFILE_ERRORS.inputTypes });
  });

  it('推理等级无非 off 档拒绝', () => {
    expect(
      applyProviderUpsert(
        emptySnapshot(),
        {
          ...customBody(),
          reasoningEfforts: [{ level: 'off' }],
        },
        ctx,
      ),
    ).toEqual({ ok: false, error: MODEL_PROFILE_ERRORS.reasoningRequired });
  });

  it('custom 占用目录 id 拒绝', () => {
    expect(
      applyProviderUpsert(emptySnapshot(), { ...customBody(), providerId: 'openai' }, ctx),
    ).toEqual({ ok: false, error: MODEL_PROFILE_ERRORS.catalogIdTaken });
  });

  it('providerId 推导为 DEEPSEEK_API_KEY 时拒绝', () => {
    const r = applyProviderUpsert(
      emptySnapshot(),
      { ...customBody(), providerId: 'deepseek' },
      ctx,
    );
    expect(r).toEqual({ ok: false, error: MODEL_PROFILE_ERRORS.apiKeyEnvConflict });
  });

  it('与已有 provider 的 apiKeyEnv 重复时拒绝', () => {
    const snap: ModelSnapshot = {
      deepseekApiKey: null,
      providers: [
        stubSaved({
          kind: 'custom',
          providerId: 'legacy-alias',
          apiKeyEnv: 'FOO_BAR_API_KEY',
        }),
      ],
    };
    const r = applyProviderUpsert(
      snap,
      {
        ...customBody(),
        providerId: 'foo-bar',
        displayName: 'Foo Bar',
      },
      ctx,
    );
    expect(r).toEqual({ ok: false, error: MODEL_PROFILE_ERRORS.apiKeyEnvConflict });
  });
});

describe('validateDefaultModel', () => {
  it('模型无 reasoningEfforts 时拒绝档位', () => {
    const snap: ModelSnapshot = {
      deepseekApiKey: null,
      providers: [
        stubSaved({
          kind: 'custom',
          providerId: 'plain-gw',
          models: [{ id: 'm1', inputTypes: ['text'] }],
        }),
      ],
    };
    expect(
      validateDefaultModel(snap, {
        provider: 'plain-gw',
        model: 'm1',
        reasoningEffort: 'high',
      }),
    ).toEqual({ ok: false, error: MODEL_PROFILE_ERRORS.defaultModelReasoning });
  });

  it('模型 reasoningEfforts 为空数组时拒绝档位', () => {
    const snap: ModelSnapshot = {
      deepseekApiKey: null,
      providers: [
        stubSaved({
          kind: 'custom',
          providerId: 'empty-efforts',
          models: [{ id: 'm1', inputTypes: ['text'], reasoningEfforts: [] }],
        }),
      ],
    };
    expect(
      validateDefaultModel(snap, {
        provider: 'empty-efforts',
        model: 'm1',
        reasoningEffort: 'high',
      }),
    ).toEqual({ ok: false, error: MODEL_PROFILE_ERRORS.defaultModelReasoning });
  });

  it('旧数据提供商级 reasoningEfforts 并入模型后可选档位', () => {
    const snap: ModelSnapshot = {
      deepseekApiKey: null,
      providers: [
        stubSaved({
          kind: 'custom',
          providerId: 'legacy-gw',
          models: [{ id: 'm1', inputTypes: ['text'] }],
          reasoningEfforts: [{ level: 'high', sendValue: 'high' }],
        }),
      ],
    };
    expect(
      validateDefaultModel(snap, {
        provider: 'legacy-gw',
        model: 'm1',
        reasoningEffort: 'high',
      }),
    ).toEqual({
      ok: true,
      value: { provider: 'legacy-gw', model: 'm1', reasoningEffort: 'high' },
    });
  });
});

describe('applyProviderDelete', () => {
  it('删除存在的行', () => {
    let r = applyProviderUpsert(emptySnapshot(), customBody(), ctx);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    r = applyProviderDelete(r.snapshot, 'my-gateway');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.snapshot.providers).toHaveLength(0);
  });
});
