/**
 * @file 模型配置凭据 refs 写入
 * @desc 输入 .credentials.yaml 全文、企业快照与下发 JSON；输出新凭据全文。仅管理模型相关 refs。
 * @author felix-he
 */
import {
  enterpriseSnapshotApiKeyEnvs,
  type EnterpriseModelSnapshot,
} from './enterprise-snapshot.js';
import { parseOverlayContent } from '../patch/overlay-writer.js';
import { yamlScalar, type PatchProviderInput } from './patch.js';

export const DEEPSEEK_CREDENTIAL_REF = 'DEEPSEEK_API_KEY';

export interface ModelProfileCredentialsInput {
  deepseekApiKey: string | null;
  catalogProviders: Array<Pick<PatchProviderInput, 'apiKeyEnv' | 'apiKey'>>;
  customProviders: Array<Pick<PatchProviderInput, 'apiKeyEnv' | 'apiKey'>>;
}

const LLM_PI_AI_ID = 'llm-pi-ai';
const TOP_ID_RE = /^- id: (.+)$/;
const TOP_ENTRY_RE = /^- (id: |insert:)/;
const API_KEY_ENV_RE = /^\s+apiKeyEnv:\s+(\S+)\s*$/;
const REF_KEY_LINE_RE = /^ {2}([A-Za-z0-9_]+):\s*(.*)$/;

function collectEntryBodies(lines: string[], entryId: string): string[][] {
  const bodies: string[][] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    const m = TOP_ID_RE.exec(line);
    if (m && m[1]?.trim() === entryId) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !TOP_ENTRY_RE.test(lines[i] ?? '')) {
        body.push(lines[i] ?? '');
        i++;
      }
      bodies.push(body);
      continue;
    }
    i++;
  }
  return bodies;
}

function apiKeyEnvsFromBodies(bodies: string[][]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const body of bodies) {
    for (const line of body) {
      const m = API_KEY_ENV_RE.exec(line);
      if (!m) continue;
      const env = m[1] ?? '';
      if (!env || seen.has(env)) continue;
      seen.add(env);
      out.push(env);
    }
  }
  return out;
}

function mergedCredentialProviders(
  doc: ModelProfileCredentialsInput,
): Array<Pick<PatchProviderInput, 'apiKeyEnv' | 'apiKey'>> {
  return [...doc.catalogProviders, ...doc.customProviders];
}

/**
 * 从 patch 全文收集 `llm-pi-ai` 条目（用户区与各标记块）内出现的 apiKeyEnv
 */
export function collectLlmPiAiApiKeyEnvs(patchRaw: string): string[] {
  const state = parseOverlayContent(patchRaw);
  const bodies = collectEntryBodies(state.userLines, LLM_PI_AI_ID);
  return apiKeyEnvsFromBodies(bodies);
}

function buildWriteMap(doc: ModelProfileCredentialsInput): Map<string, string | null> {
  const map = new Map<string, string | null>();
  for (const p of mergedCredentialProviders(doc)) {
    map.set(p.apiKeyEnv, p.apiKey ?? null);
  }
  map.set(DEEPSEEK_CREDENTIAL_REF, doc.deepseekApiKey);
  return map;
}

function nextApiKeyEnvs(doc: ModelProfileCredentialsInput): Set<string> {
  return new Set(mergedCredentialProviders(doc).map((p) => p.apiKeyEnv));
}

function removedProviderEnvs(
  enterpriseSnapshot: EnterpriseModelSnapshot | null,
  doc: ModelProfileCredentialsInput,
): Set<string> {
  const prev = enterpriseSnapshotApiKeyEnvs(enterpriseSnapshot);
  const next = nextApiKeyEnvs(doc);
  const removed = new Set<string>();
  for (const env of prev) {
    if (!next.has(env)) removed.add(env);
  }
  return removed;
}

function isManagedRefKey(
  key: string,
  writeMap: Map<string, string | null>,
  removedEnvs: Set<string>,
): boolean {
  if (key === DEEPSEEK_CREDENTIAL_REF) return true;
  if (removedEnvs.has(key)) return true;
  return writeMap.has(key);
}

function shouldOmitManagedRef(
  key: string,
  writeMap: Map<string, string | null>,
  removedEnvs: Set<string>,
): boolean {
  if (removedEnvs.has(key)) return true;
  const value = writeMap.get(key);
  if (value === undefined) return false;
  return value === null;
}

function renderRefLine(key: string, value: string): string {
  return `  ${key}: ${yamlScalar(value)}`;
}

function appendRefsBlock(lines: string[], writeMap: Map<string, string | null>): string[] {
  const out = [...lines];
  const insertAt = out.length;
  const newRefs: string[] = ['refs:'];
  for (const [key, value] of writeMap) {
    if (value !== null && value !== '') newRefs.push(renderRefLine(key, value));
  }
  out.splice(insertAt, 0, ...newRefs);
  return out;
}

function ensureTrailingNewline(text: string): string {
  if (text === '') return '';
  return text.endsWith('\n') ? text : `${text}\n`;
}

/**
 * 按登录下发JSON数据更新 `.credentials.yaml` 的 refs；企业与其它非模型键原样保留
 */
export function applyModelProfileToCredentials(
  credentialsRaw: string,
  doc: ModelProfileCredentialsInput,
  enterpriseSnapshot: EnterpriseModelSnapshot | null = null,
): string {
  const writeMap = buildWriteMap(doc);
  const removedEnvs = removedProviderEnvs(enterpriseSnapshot, doc);
  const written = new Set<string>();

  if (!credentialsRaw.trim()) {
    const lines = ['version: 1', 'records: {}', 'refs:'];
    for (const [key, value] of writeMap) {
      if (value !== null && value !== '') {
        lines.push(renderRefLine(key, value));
        written.add(key);
      }
    }
    return ensureTrailingNewline(lines.join('\n'));
  }

  const lines = credentialsRaw.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let refsIdx = -1;
  let inRefs = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';

    if (line === 'refs:') {
      refsIdx = out.length;
      out.push(line);
      inRefs = true;
      continue;
    }

    if (inRefs) {
      if (line.startsWith('  ')) {
        const parsed = REF_KEY_LINE_RE.exec(line);
        if (parsed) {
          const key = parsed[1] ?? '';
          if (isManagedRefKey(key, writeMap, removedEnvs)) {
            if (shouldOmitManagedRef(key, writeMap, removedEnvs)) continue;
            const value = writeMap.get(key);
            if (value !== null && value !== undefined && value !== '') {
              out.push(renderRefLine(key, value));
              written.add(key);
            }
            continue;
          }
        }
      } else if (line.trim() !== '') {
        inRefs = false;
      }
    }

    out.push(line);
  }

  const pending: string[] = [];
  for (const [key, value] of writeMap) {
    if (written.has(key)) continue;
    if (value === null || value === '') continue;
    pending.push(renderRefLine(key, value));
  }

  if (refsIdx < 0) {
    return ensureTrailingNewline(appendRefsBlock(out, writeMap).join('\n'));
  }

  if (pending.length > 0) {
    let insertAt = refsIdx + 1;
    while (insertAt < out.length && (out[insertAt] ?? '').startsWith('  ')) insertAt++;
    out.splice(insertAt, 0, ...pending);
  }

  return ensureTrailingNewline(out.join('\n'));
}
