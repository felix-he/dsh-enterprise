/**
 * @file 专家版本详情投影
 * @desc 按版本从库里 patchYaml 与 bundle tar 投影名称、人格、插件、包内技能与 capability.json 工具清单；
 *   不执行 !!js，不把整包 patch/tar 下发给浏览器。
 * @author felix-he
 */
import { existsSync, readFileSync } from 'node:fs';
import { Schema, parse as parseYaml } from 'yaml';
import { splitFrontmatter } from '../kb/scanner.js';
import { propertiesFromRecord, type SkillMarkdownProperty } from '../skills/markdown.js';
import { bundleAbsPath } from './bundle-store.js';

const AGENT_PRESET_PKG = '@deepseek-ai/dsh-agent-preset';
const SKILL_MD_RE = /^skills\/[^/]+\/SKILL\.md$/;
const CAPABILITY_PATH = 'capability.json';

const PLUGIN_ROLES: Record<string, string> = {
  persona: '人格',
  'agent-instructions': '会话指令',
  'tool-pwsh': 'PowerShell',
  'tool-fs': '文件系统',
  'tool-fs-search': '文件搜索',
  'tool-jobs': '任务',
  'skill-filesystem': '技能目录',
  'tool-skill': '技能调用',
  'tool-ask-user': '提问',
  'tool-todo': '待办',
};

const presetPatchSchema = new Schema({
  customTags: [
    {
      tag: 'tag:yaml.org,2002:js',
      resolve(src: string) {
        return src;
      },
      identify: (value: unknown) => typeof value === 'string',
    },
  ],
});

const yamlParseOpts = { schema: presetPatchSchema };

export interface PresetVersionProfile {
  name: string | null;
  description: string | null;
}

export interface PresetPluginProjection {
  id: string;
  packageName: string;
  origin: 'runtime' | 'bundled';
  role: string | null;
  configSummary: string | null;
}

export type PresetSkillProperty = SkillMarkdownProperty;

export interface PresetSkillProjection {
  name: string;
  description: string;
  body: string;
  properties: PresetSkillProperty[];
}

export interface PresetToolParameter {
  name: string;
  type: string;
  required: boolean;
  description: string;
}

export interface PresetToolProjection {
  name: string;
  description: string;
  pluginId: string | null;
  parameters: PresetToolParameter[];
}

export interface PresetPatchProjection {
  declaration: 'ok' | 'unreadable';
  name: string | null;
  description: string | null;
  persona: string | null;
  plugins: PresetPluginProjection[];
}

export interface PresetVersionDetail extends PresetPatchProjection {
  presetId: string;
  version: string;
  status: string;
  sha256: string;
  size: number;
  bundlePath: string;
  createdAt: string;
  submittedBy: string | null;
  parentVersionId: string | null;
  skills: PresetSkillProjection[];
  tools: PresetToolProjection[];
  toolsManifest: 'present' | 'absent' | 'invalid';
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function latestByCreatedAt<T extends { createdAt: string }>(items: T[]): T | null {
  let best: T | null = null;
  for (const item of items) {
    if (!best || Date.parse(item.createdAt) > Date.parse(best.createdAt)) best = item;
  }
  return best;
}

/** 列表展示版本：最新已发布 → 最新草稿 → 最新一条 */
export function pickDisplayPresetVersion<
  T extends { version: string; status: string; createdAt: string },
>(versions: T[]): T | null {
  const published = latestByCreatedAt(versions.filter((v) => v.status === 'published'));
  if (published) return published;
  const draft = latestByCreatedAt(versions.filter((v) => v.status === 'draft'));
  if (draft) return draft;
  return latestByCreatedAt(versions);
}

function findAgentPresetConfig(doc: unknown): Record<string, unknown> | null {
  if (!Array.isArray(doc)) return null;
  for (const op of doc) {
    const opRec = asRecord(op);
    if (!opRec) continue;
    const insert = opRec.insert;
    if (!Array.isArray(insert)) continue;
    for (const item of insert) {
      const itemRec = asRecord(item);
      if (!itemRec) continue;
      if (itemRec.name !== AGENT_PRESET_PKG) continue;
      const config = asRecord(itemRec.config);
      if (config) return config;
    }
  }
  return null;
}

function pluginOrigin(packageName: string): 'runtime' | 'bundled' {
  return packageName.startsWith('@deepseek-ai/') ? 'runtime' : 'bundled';
}

function buildConfigSummary(
  pluginId: string,
  config: Record<string, unknown> | null,
): string | null {
  if (!config) return null;
  const parts: string[] = [];
  const maxBytes = config.maxBytes;
  if (typeof maxBytes === 'number' && Number.isFinite(maxBytes)) {
    parts.push(`上限 ${maxBytes} 字节`);
  }
  if (pluginId === 'skill-filesystem') {
    parts.push('指向本版本包内 skills/');
  }
  if (config.sampleOverCapGlobResults === false) {
    parts.push('超限结果不抽样');
  }
  if (config.allowParallelInProgress === true) {
    parts.push('允许并行进行中');
  }
  return parts.length > 0 ? parts.join('；') : null;
}

export function projectPresetPatch(patchYaml: string): PresetPatchProjection {
  let doc: unknown;
  try {
    doc = parseYaml(patchYaml, yamlParseOpts);
  } catch {
    return { declaration: 'unreadable', name: null, description: null, persona: null, plugins: [] };
  }
  const config = findAgentPresetConfig(doc);
  if (!config) {
    return { declaration: 'unreadable', name: null, description: null, persona: null, plugins: [] };
  }
  const name = asString(config.name);
  const description = asString(config.description);
  let persona: string | null = null;
  const plugins: PresetPluginProjection[] = [];
  const pluginList = config.plugins;
  if (Array.isArray(pluginList)) {
    for (const item of pluginList) {
      const itemRec = asRecord(item);
      if (!itemRec) continue;
      const id = asString(itemRec.id);
      const packageName = asString(itemRec.name);
      if (!id || !packageName) continue;
      if (id === 'persona') {
        const pConfig = asRecord(itemRec.config);
        const prefix = pConfig ? asString(pConfig.prefix) : null;
        if (prefix) persona = prefix;
      }
      plugins.push({
        id,
        packageName,
        origin: pluginOrigin(packageName),
        role: PLUGIN_ROLES[id] ?? null,
        configSummary: buildConfigSummary(id, asRecord(itemRec.config)),
      });
    }
  }
  return { declaration: 'ok', name, description, persona, plugins };
}

export function projectPresetProfile(patchYaml: string): PresetVersionProfile | null {
  const patch = projectPresetPatch(patchYaml);
  if (patch.declaration === 'unreadable') return null;
  return { name: patch.name, description: patch.description };
}

function safeTarPath(entryPath: string): string | null {
  const normalized = entryPath.replace(/^\.\//, '').replace(/\\/g, '/');
  if (!normalized || normalized.includes('\0')) return null;
  const segments = normalized.split('/');
  if (segments.some((seg) => seg === '..')) return null;
  return normalized;
}

function parseUstarHeader(buf: Buffer, offset: number) {
  const block = buf.subarray(offset, offset + 512);
  const name = block.subarray(0, 100).toString('utf8').replace(/\0.*$/s, '');
  const prefix = block.subarray(345, 500).toString('utf8').replace(/\0.*$/s, '');
  const entryName = prefix ? `${prefix}/${name}` : name;
  const magic = block.subarray(257, 263).toString('ascii');
  const typeflag = String.fromCharCode(block[156] ?? 0);
  const sizeField = block.subarray(124, 136).toString('ascii');
  const size = Number.parseInt(sizeField.replace(/[^0-7]/g, ''), 8) || 0;
  return { name: entryName, magic, typeflag, size };
}

function scanTarBuffer(buf: Buffer, selector: (path: string) => boolean): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  let offset = 0;
  while (offset + 512 <= buf.length) {
    const header = parseUstarHeader(buf, offset);
    if (header.magic !== 'ustar\0' || header.name === '') break;
    offset += 512;
    if (header.typeflag === '0' || header.typeflag === '\0') {
      const content = buf.subarray(offset, offset + header.size);
      const pad = (512 - (header.size % 512)) % 512;
      offset += header.size + pad;
      const safe = safeTarPath(header.name);
      if (safe && selector(safe)) out.set(safe, content);
    } else {
      offset += header.size;
    }
  }
  return out;
}

function readTarSelections(
  tarPath: string,
  selector: (path: string) => boolean,
): Map<string, Buffer> {
  if (!existsSync(tarPath)) return new Map();
  try {
    const buf = readFileSync(tarPath);
    return scanTarBuffer(buf, selector);
  } catch {
    return new Map();
  }
}

function parseSkillFile(buf: Buffer): PresetSkillProjection | null {
  const raw = buf.toString('utf8');
  const { frontmatter, content } = splitFrontmatter(raw);
  if (!frontmatter) return null;
  let meta: unknown;
  try {
    meta = parseYaml(frontmatter);
  } catch {
    return null;
  }
  const rec = asRecord(meta);
  if (!rec) return null;
  const name = asString(rec.name);
  const description = asString(rec.description);
  if (!name || !description) return null;
  return {
    name,
    description,
    body: content.replace(/^\n/, ''),
    properties: propertiesFromRecord(rec),
  };
}

function normalizeToolsManifest(json: unknown): {
  tools: PresetToolProjection[];
  toolsManifest: 'present' | 'invalid';
} {
  if (typeof json !== 'object' || json === null || Array.isArray(json)) {
    return { tools: [], toolsManifest: 'invalid' };
  }
  const toolsRaw = (json as Record<string, unknown>).tools;
  if (!Array.isArray(toolsRaw)) return { tools: [], toolsManifest: 'invalid' };
  const tools: PresetToolProjection[] = [];
  for (const item of toolsRaw) {
    const rec = asRecord(item);
    if (!rec) return { tools: [], toolsManifest: 'invalid' };
    const name = asString(rec.name);
    const description = asString(rec.description);
    if (!name || !description) return { tools: [], toolsManifest: 'invalid' };
    const pluginId =
      rec.pluginId === null || rec.pluginId === undefined
        ? null
        : typeof rec.pluginId === 'string'
          ? rec.pluginId
          : null;
    const parameters: PresetToolParameter[] = [];
    const paramsRaw = rec.parameters;
    if (Array.isArray(paramsRaw)) {
      for (const p of paramsRaw) {
        const pRec = asRecord(p);
        if (!pRec) continue;
        const pName = asString(pRec.name);
        const pType = asString(pRec.type);
        const pDesc = typeof pRec.description === 'string' ? pRec.description : '';
        if (!pName || !pType) continue;
        parameters.push({
          name: pName,
          type: pType,
          required: pRec.required === true,
          description: pDesc,
        });
      }
    }
    tools.push({ name, description, pluginId, parameters });
  }
  return { tools, toolsManifest: 'present' };
}

export async function projectPresetBundle(bundleRelPath: string): Promise<{
  skills: PresetSkillProjection[];
  tools: PresetToolProjection[];
  toolsManifest: 'present' | 'absent' | 'invalid';
}> {
  const tarPath = bundleAbsPath(bundleRelPath);
  const files = readTarSelections(
    tarPath,
    (path) => path === CAPABILITY_PATH || SKILL_MD_RE.test(path),
  );
  const skills: PresetSkillProjection[] = [];
  for (const [path, buf] of files) {
    if (!SKILL_MD_RE.test(path)) continue;
    const skill = parseSkillFile(buf);
    if (skill) skills.push(skill);
  }
  skills.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));

  const capBuf = files.get(CAPABILITY_PATH);
  if (!capBuf) {
    return { skills, tools: [], toolsManifest: 'absent' };
  }
  let json: unknown;
  try {
    json = JSON.parse(capBuf.toString('utf8'));
  } catch {
    return { skills, tools: [], toolsManifest: 'invalid' };
  }
  const manifest = normalizeToolsManifest(json);
  return { skills, tools: manifest.tools, toolsManifest: manifest.toolsManifest };
}

export interface PresetVersionRow {
  presetId: string;
  version: string;
  status: string;
  bundleSha256: string;
  bundleSize: number;
  bundlePath: string;
  patchYaml: string;
  parentVersionId: string | null;
  createdAt: Date;
}

export async function buildPresetVersionDetail(
  row: PresetVersionRow,
  submittedByDisplay: string | null,
): Promise<PresetVersionDetail> {
  const patch = projectPresetPatch(row.patchYaml);
  const bundle = await projectPresetBundle(row.bundlePath);
  return {
    presetId: row.presetId,
    version: row.version,
    status: row.status,
    sha256: row.bundleSha256,
    size: row.bundleSize,
    bundlePath: row.bundlePath,
    createdAt: row.createdAt.toISOString(),
    submittedBy: submittedByDisplay,
    parentVersionId: row.parentVersionId,
    name: patch.name,
    description: patch.description,
    persona: patch.persona,
    declaration: patch.declaration,
    plugins: patch.plugins,
    skills: bundle.skills,
    tools: bundle.tools,
    toolsManifest: bundle.toolsManifest,
  };
}
