/**
 * @file 从用户区 patch 解析 llm-pi-ai providers
 * @desc 与 renderLlmPiAiUserEntry 对称的行级解析；仅认用户区条目。
 * @author felix-he
 */
import { parseOverlayContent } from '../patch/overlay-writer.js';
import type { InputType, PatchModelInput, PatchProviderInput, ProviderProtocol } from './patch.js';

const LLM_PI_AI_ID = 'llm-pi-ai';
const TOP_ID_RE = /^- id: (.+)$/;
const TOP_ENTRY_RE = /^- (id: |insert:)/;
const PROVIDERS_LINE = '    providers:';
const PROVIDER_KEY_RE = /^ {6}([a-z0-9-]+):\s*$/;

function unquoteScalar(raw: string): string {
  const t = raw.trim();
  if (t.startsWith('"') && t.endsWith('"')) {
    return t.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  }
  return t;
}

function extractUserLlmPiAiBody(userLines: string[]): string[] | null {
  let i = 0;
  while (i < userLines.length) {
    const line = userLines[i] ?? '';
    const m = TOP_ID_RE.exec(line);
    if (m && m[1]?.trim() === LLM_PI_AI_ID) {
      const body: string[] = [];
      i++;
      while (i < userLines.length && !TOP_ENTRY_RE.test(userLines[i] ?? '')) {
        body.push(userLines[i] ?? '');
        i++;
      }
      return body;
    }
    i++;
  }
  return null;
}

function scalarAfterPrefix(line: string, prefix: string): string | undefined {
  if (!line.startsWith(prefix)) return undefined;
  return unquoteScalar(line.slice(prefix.length));
}

function parseModelBlock(
  lines: string[],
  start: number,
): { model: PatchModelInput; next: number } | null {
  const first = lines[start] ?? '';
  const idMatch = /^ {10}- id: (.+)$/.exec(first);
  if (!idMatch) return null;
  const model: PatchModelInput = { id: unquoteScalar(idMatch[1] ?? '') };
  let i = start + 1;
  const inputTypes: InputType[] = [];
  let inInput = false;
  let inReasoning = false;
  const reasoning: PatchModelInput['reasoningEfforts'] = [];

  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (PROVIDER_KEY_RE.test(line)) break;
    if (/^ {10}- id: /.test(line)) break;
    if (/^ {8}[a-z0-9-]+:\s*$/.test(line) && !line.startsWith('          ')) break;

    const name = scalarAfterPrefix(line, '          name: ');
    if (name !== undefined) model.displayName = name;

    const cw = scalarAfterPrefix(line, '          contextWindow: ');
    if (cw !== undefined) model.contextWindow = Number.parseInt(cw, 10);

    const mt = scalarAfterPrefix(line, '          maxTokens: ');
    if (mt !== undefined) model.maxOutput = Number.parseInt(mt, 10);

    if (line.trim() === 'input:') {
      inInput = true;
      inReasoning = false;
      i++;
      continue;
    }
    if (inInput) {
      const item = /^ {12}- (text|image)\s*$/.exec(line);
      if (item) {
        inputTypes.push(item[1] as InputType);
        i++;
        continue;
      }
      inInput = false;
    }

    if (line.trim() === 'reasoningEfforts:') {
      inReasoning = true;
      i++;
      continue;
    }
    if (inReasoning) {
      const effort = /^ {12}([a-z0-9-]+):\s*(.*)$/.exec(line);
      if (effort) {
        const level = effort[1] ?? '';
        const sendRaw = (effort[2] ?? '').trim();
        const sendValue =
          sendRaw === 'null' || sendRaw === ''
            ? level === 'off'
              ? undefined
              : ''
            : unquoteScalar(sendRaw);
        reasoning.push({ level, sendValue });
        i++;
        continue;
      }
      inReasoning = false;
    }

    i++;
  }

  if (inputTypes.length > 0) model.inputTypes = inputTypes;
  if (reasoning.length > 0) model.reasoningEfforts = reasoning;
  return { model, next: i };
}

function parseProviderBlock(
  lines: string[],
  start: number,
  providerId: string,
): PatchProviderInput | null {
  const innerPrefix = '        ';
  let displayName = providerId;
  let apiKeyEnv = '';
  let protocol: ProviderProtocol = 'openai-completions';
  let baseUrl = '';
  const models: PatchModelInput[] = [];
  let i = start + 1;

  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (PROVIDER_KEY_RE.test(line)) break;
    if (line === PROVIDERS_LINE || (/^ {4}\S/.test(line) && !line.startsWith(innerPrefix))) break;

    const dn = scalarAfterPrefix(line, `${innerPrefix}displayName: `);
    if (dn !== undefined) displayName = dn;
    const env = scalarAfterPrefix(line, `${innerPrefix}apiKeyEnv: `);
    if (env !== undefined) apiKeyEnv = env;
    const api = scalarAfterPrefix(line, `${innerPrefix}api: `);
    if (
      api !== undefined &&
      (api === 'openai-completions' || api === 'openai-responses' || api === 'anthropic-messages')
    ) {
      protocol = api;
    }
    const url = scalarAfterPrefix(line, `${innerPrefix}baseURL: `);
    if (url !== undefined) baseUrl = url;

    if (line.trim() === 'models:') {
      i++;
      while (i < lines.length) {
        const peek = lines[i] ?? '';
        if (PROVIDER_KEY_RE.test(peek)) break;
        if (!/^ {10}- id: /.test(peek)) break;
        const parsed = parseModelBlock(lines, i);
        if (!parsed) break;
        models.push(parsed.model);
        i = parsed.next;
      }
      continue;
    }
    i++;
  }

  if (!apiKeyEnv || !baseUrl) return null;
  return {
    providerId,
    displayName,
    protocol,
    baseUrl,
    apiKeyEnv,
    models,
  };
}

/**
 * 从 patch 用户区解析 `llm-pi-ai` 的 providers；无条目时返回 null
 */
export function parseLlmPiAiProvidersFromUserPatch(patchRaw: string): PatchProviderInput[] | null {
  const state = parseOverlayContent(patchRaw);
  const body = extractUserLlmPiAiBody(state.userLines);
  if (!body) return null;

  const providersIdx = body.findIndex((l) => l === PROVIDERS_LINE);
  if (providersIdx < 0) return null;

  const providers: PatchProviderInput[] = [];
  let i = providersIdx + 1;
  while (i < body.length) {
    const line = body[i] ?? '';
    const keyMatch = PROVIDER_KEY_RE.exec(line);
    if (!keyMatch) {
      i++;
      continue;
    }
    const providerId = keyMatch[1] ?? '';
    const parsed = parseProviderBlock(body, i, providerId);
    if (parsed) providers.push(parsed);
    i++;
    while (i < body.length) {
      if (PROVIDER_KEY_RE.test(body[i] ?? '')) break;
      if (/^ {4}\S/.test(body[i] ?? '') && !/^ {8}/.test(body[i] ?? '')) break;
      i++;
    }
  }

  return providers.length > 0 ? providers : null;
}
