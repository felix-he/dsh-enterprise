/**
 * @file 模型配置用户区 patch 写入
 * @desc 输入 cordis.patch 全文与下发JSON数据中的两类提供商；输出新全文。按 id 全文去重写入。
 * @author felix-he
 */
import { parsePatchFile, renderPatchFile } from '../patch/patch-file.js';
import { yamlScalar } from '../patch/yaml-scalar.js';
import type { EnterpriseModelSnapshot } from './enterprise-snapshot.js';
import { mergeProvidersWithEnterpriseSnapshot } from './patch-merge.js';
import { parseLlmPiAiProvidersFromUserPatch } from './patch-parse.js';

/** 与 server `SyncProvider` 字段对齐；可直接传入 GET /api/model-profile 响应子集 */
export const PROVIDER_PROTOCOLS = [
  'openai-completions',
  'openai-responses',
  'anthropic-messages',
] as const;
export type ProviderProtocol = (typeof PROVIDER_PROTOCOLS)[number];

export const INPUT_TYPES = ['text', 'image'] as const;
export type InputType = (typeof INPUT_TYPES)[number];

export interface PatchModelInput {
  id: string;
  displayName?: string;
  contextWindow?: number;
  maxOutput?: number;
  inputTypes?: InputType[];
  reasoningEfforts?: PatchReasoningEffort[];
}

export interface PatchReasoningEffort {
  level: string;
  sendValue?: string;
}

export interface PatchProviderInput {
  providerId: string;
  displayName: string;
  protocol: ProviderProtocol;
  baseUrl: string;
  apiKeyEnv: string;
  apiKey?: string | null;
  models: PatchModelInput[];
  /** @deprecated 仅读旧下发；新数据写在各 model 上 */
  reasoningEfforts?: PatchReasoningEffort[];
}

export interface DefaultModelPatchInput {
  provider: string;
  model: string;
  reasoningEffort: string;
}

export interface ModelProfilePatchInput {
  catalogProviders: PatchProviderInput[];
  customProviders: PatchProviderInput[];
  /** 有值时整段替换用户区 agent-default-model，并删除其它位置的同 id */
  defaultModel?: DefaultModelPatchInput | null;
}

import { removePatchEntryById } from '../patch/patch-entry.js';

export { removePatchEntryById } from '../patch/patch-entry.js';

const LLM_PI_AI_ID = 'llm-pi-ai';
const AGENT_DEFAULT_MODEL_ID = 'agent-default-model';

export { yamlScalar } from '../patch/yaml-scalar.js';

function renderReasoningEffortsMap(levels: PatchReasoningEffort[], indent: string): string[] {
  const lines: string[] = [`${indent}reasoningEfforts:`];
  for (const { level, sendValue } of levels) {
    if (level === 'off') {
      const v = sendValue === undefined || sendValue === '' ? 'null' : yamlScalar(sendValue);
      lines.push(`${indent}  off: ${v}`);
    } else {
      lines.push(`${indent}  ${level}: ${yamlScalar(sendValue ?? '')}`);
    }
  }
  return lines;
}

function renderModelYaml(model: PatchModelInput, indent: string): string[] {
  const lines: string[] = [`${indent}- id: ${model.id}`];
  const name = model.displayName?.trim() || model.id;
  lines.push(`${indent}  name: ${yamlScalar(name)}`);
  if (model.contextWindow !== undefined) {
    lines.push(`${indent}  contextWindow: ${model.contextWindow}`);
  }
  if (model.maxOutput !== undefined) {
    lines.push(`${indent}  maxTokens: ${model.maxOutput}`);
  }
  const input = model.inputTypes?.length ? model.inputTypes : ['text'];
  lines.push(`${indent}  input:`);
  for (const t of input) {
    lines.push(`${indent}    - ${t}`);
  }
  if (model.reasoningEfforts?.length) {
    lines.push(...renderReasoningEffortsMap(model.reasoningEfforts, `${indent}  `));
  }
  return lines;
}

function renderProviderYaml(provider: PatchProviderInput, indent: string): string[] {
  const key = provider.providerId;
  const lines: string[] = [`${indent}${key}:`];
  const inner = `${indent}  `;
  lines.push(`${inner}displayName: ${yamlScalar(provider.displayName)}`);
  lines.push(`${inner}apiKeyEnv: ${provider.apiKeyEnv}`);
  lines.push(`${inner}api: ${provider.protocol}`);
  lines.push(`${inner}baseURL: ${yamlScalar(provider.baseUrl)}`);
  lines.push(`${inner}models:`);
  for (const model of provider.models) {
    lines.push(...renderModelYaml(model, inner + '  '));
  }
  return lines;
}

/** 生成用户区单条 `agent-default-model`（三字段整段，不合并旧 config） */
export function renderAgentDefaultModelEntry(value: DefaultModelPatchInput): string {
  return [
    `- id: ${AGENT_DEFAULT_MODEL_ID}`,
    '  config:',
    `    provider: ${yamlScalar(value.provider)}`,
    `    model: ${yamlScalar(value.model)}`,
    `    reasoningEffort: ${yamlScalar(value.reasoningEffort)}`,
  ].join('\n');
}

/** 生成用户区单条 `llm-pi-ai` 官方形态 YAML（多行） */
export function renderLlmPiAiUserEntry(providers: PatchProviderInput[]): string {
  const lines: string[] = [
    `- id: ${LLM_PI_AI_ID}`,
    `  name: "@deepseek-ai/dsh-llm-pi-ai"`,
    '  config:',
    '    providers:',
  ];
  for (const p of providers) {
    lines.push(...renderProviderYaml(p, '      '));
  }
  return lines.join('\n');
}

/**
 * 将下发JSON数据中的提供商写入用户区 `llm-pi-ai`；有企业快照时按规则合并。剥离标记块内错误条目。
 * 有 `defaultModel` 时整段替换 `agent-default-model`；无 `defaultModel` 时仅当企业快照 `defaultModelApplied` 为 true 时删除该条目（治理端清除后下一次同步撤掉企业写入项），否则不改动本机已有条目。
 */
export function applyModelProfileToPatch(
  patchRaw: string,
  doc: ModelProfilePatchInput,
  enterpriseSnapshot: EnterpriseModelSnapshot | null = null,
): string {
  const parsed = parsePatchFile(patchRaw);
  let entryLines = removePatchEntryById(parsed.entryLines, LLM_PI_AI_ID);
  if (doc.defaultModel) {
    entryLines = removePatchEntryById(entryLines, AGENT_DEFAULT_MODEL_ID);
  } else if (enterpriseSnapshot?.defaultModelApplied === true) {
    entryLines = removePatchEntryById(entryLines, AGENT_DEFAULT_MODEL_ID);
  }

  const patchProviders = parseLlmPiAiProvidersFromUserPatch(patchRaw);
  const providers = mergeProvidersWithEnterpriseSnapshot(patchProviders, doc, enterpriseSnapshot);
  if (providers.length > 0) {
    const entry = renderLlmPiAiUserEntry(providers);
    entryLines.push(...entry.split('\n'));
  }
  if (doc.defaultModel) {
    entryLines.push(...renderAgentDefaultModelEntry(doc.defaultModel).split('\n'));
  }

  return renderPatchFile({ ...parsed, entryLines });
}
