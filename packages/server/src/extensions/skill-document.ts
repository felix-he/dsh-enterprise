/**
 * @file 技能 SKILL.md 正文与布尔开关解析
 * @desc 治理端详情 admin 技能版本行 skillDocument 的数据面：解包后读根直属
 *   <技能名>/SKILL.md。properties 与专家包内技能同一 YAML 投影；布尔键仍按提交侧
 *   平铺词法给出，阅读区不使用这两项。正文为围栏后段或全文。
 * @author felix-he
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { splitFrontmatter } from '../kb/scanner.js';
import { propertiesFromFrontmatter, type SkillMarkdownProperty } from '../skills/markdown.js';
import { type ReviewExtractDeps, withExtractedBundle } from './review.js';

const skillDocumentCache = new Map<string, SkillDocumentPayload>();

/** 单测：清空技能解包缓存 */
export function clearSkillDocumentCacheForTest(): void {
  skillDocumentCache.clear();
}

export type SkillInvocationState = 'allowed' | 'disabled' | 'undeclared';
export type SkillUserInvocableState = 'enabled' | 'disabled' | 'undeclared';

export interface SkillDocumentPayload {
  body: string | null;
  properties: SkillMarkdownProperty[];
  modelInvocation: SkillInvocationState;
  userInvocable: SkillUserInvocableState;
}

const KEY_LINE_RE = /^([A-Za-z0-9_-]+):[ \t]*(.*)$/;
const BLOCK_SCALAR_RE = /^[|>][0-9]*[+-]?$/;
const BOOL_VALUES = new Set(['true', 'false', 'yes', 'no', 'on', 'off', '1', '0']);
const TRUTHY = new Set(['true', 'yes', 'on', '1']);
const FALSY = new Set(['false', 'no', 'off', '0']);

const UNDECLARED: SkillDocumentPayload = {
  body: null,
  properties: [],
  modelInvocation: 'undeclared',
  userInvocable: 'undeclared',
};

function stripPairedQuotes(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2) {
    const head = trimmed[0];
    const tail = trimmed[trimmed.length - 1];
    if ((head === "'" && tail === "'") || (head === '"' && tail === '"')) {
      return trimmed.slice(1, -1).trim();
    }
  }
  return trimmed;
}

function parseBoolToken(raw: string | undefined): boolean | null {
  if (raw === undefined) return null;
  const lower = raw.toLowerCase();
  if (!BOOL_VALUES.has(lower)) return null;
  if (TRUTHY.has(lower)) return true;
  if (FALSY.has(lower)) return false;
  return null;
}

function modelInvocationFromBool(value: boolean | null): SkillInvocationState {
  if (value === null) return 'undeclared';
  return value ? 'disabled' : 'allowed';
}

function userInvocableFromBool(value: boolean | null): SkillUserInvocableState {
  if (value === null) return 'undeclared';
  return value ? 'enabled' : 'disabled';
}

function boolValuesFromFrontmatter(frontmatter: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const line of frontmatter.split(/\r?\n/)) {
    const matched = KEY_LINE_RE.exec(line);
    if (!matched) continue;
    const value = stripPairedQuotes(matched[2] ?? '');
    if (value === '' || BLOCK_SCALAR_RE.test(value)) continue;
    values.set(matched[1]!, value);
  }
  return values;
}

/** 从 SKILL.md 全文解析 skillDocument（不读盘；解包失败由调用方兜 null 形态） */
export function parseSkillDocumentText(text: string): SkillDocumentPayload {
  const { frontmatter, content } = splitFrontmatter(text);
  const body = content.replace(/^\n/, '');
  if (!frontmatter) {
    return {
      body,
      properties: [],
      modelInvocation: 'undeclared',
      userInvocable: 'undeclared',
    };
  }
  const values = boolValuesFromFrontmatter(frontmatter);
  const disableModel = parseBoolToken(values.get('disable-model-invocation'));
  const userInvocableRaw = parseBoolToken(values.get('user-invocable'));
  return {
    body,
    properties: propertiesFromFrontmatter(frontmatter),
    modelInvocation: modelInvocationFromBool(disableModel),
    userInvocable: userInvocableFromBool(userInvocableRaw),
  };
}

/**
 * 解包技能 tar 并读 SKILL.md；读失败不抛，返回 body null 与 undeclared 开关
 */
export async function reviewSkillVersion(
  bundleRelPath: string,
  skillName: string,
  sha256: string,
  deps?: ReviewExtractDeps,
): Promise<SkillDocumentPayload> {
  const cached = skillDocumentCache.get(sha256);
  if (cached) return cached;

  try {
    const doc = await withExtractedBundle(
      bundleRelPath,
      async (extractedDir) => {
        const skillMd = join(extractedDir, skillName, 'SKILL.md');
        let text: string;
        try {
          text = await readFile(skillMd, 'utf8');
        } catch {
          return UNDECLARED;
        }
        return parseSkillDocumentText(text);
      },
      deps,
    );
    skillDocumentCache.set(sha256, doc);
    return doc;
  } catch {
    return UNDECLARED;
  }
}
