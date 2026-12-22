/**
 * @file 技能域逻辑
 * @desc 技能分支全链：SKILL.md frontmatter 行级平铺解析（镜像运行时技能发现规则）、候选
 *   列举、目录判型解析、提交字段装配与提交事务。技能版本由服务端自增，客户端携带
 *   version 即被拒绝；登记即发布（无审核闸门）。
 * @author felix-he
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { packSkillDir } from '../extension-pack.js';
import { isDirectory, isFile } from './env.js';
import { autoText, explicitText, resolveOrigin } from './fields.js';
import { postSubmit } from './http.js';

// ── 技能名规则（与服务端技能分支同规则：kebab-case；长度上限在使用处校验）──
export const SKILL_NAME_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const NAME_MAX_LENGTH = 214;

// ── SKILL.md frontmatter 解析（行级平铺 key: value，镜像运行时技能发现规则）──
// 只认「首行 --- 围栏 + 平铺键值行」形态：折叠/多行 YAML、值为空或纯块指示符（如
// description: >）的键一律视作解析不出——name/description 解析不出即校验不通过
// （保守侧：宁漏勿错，登记面质量优先，避免残次技能经提交进入市场目录）。
const KEY_LINE_RE = /^([A-Za-z0-9_-]+):[ \t]*(.*)$/;
const BLOCK_SCALAR_RE = /^[|>][0-9]*[+-]?$/;
const BOOL_KEYS = ['disable-model-invocation', 'user-invocable'];
const BOOL_VALUES = new Set(['true', 'false', 'yes', 'no', 'on', 'off', '1', '0']);

// 值处理：剥除成对单/双引号后 trim（前后空白容错，保留值内空白）
function stripPairedQuotes(value) {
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

export function parseSkillFrontmatter(text) {
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trimEnd() !== '---') {
    return { valid: false, reason: 'SKILL.md 缺少 frontmatter 围栏' };
  }
  let fenceEnd = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trimEnd() === '---') {
      fenceEnd = i;
      break;
    }
  }
  if (fenceEnd < 0) {
    return { valid: false, reason: 'SKILL.md 缺少 frontmatter 围栏' };
  }
  // 行级平铺解析：非「key: value」形态的行（注释、列表、续行、嵌套段）不产出键
  const values = new Map();
  for (let i = 1; i < fenceEnd; i++) {
    const m = KEY_LINE_RE.exec(lines[i]);
    if (!m) continue;
    const value = stripPairedQuotes(m[2]);
    if (value === '' || BLOCK_SCALAR_RE.test(value)) continue; // 值为空或块指示符 → 视作解析不出
    values.set(m[1], value);
  }
  const name = values.get('name');
  if (
    typeof name !== 'string' ||
    name === '' ||
    name.length > NAME_MAX_LENGTH ||
    !SKILL_NAME_RE.test(name)
  ) {
    return { valid: false, reason: 'frontmatter name 缺失或不是 kebab-case' };
  }
  const description = values.get('description');
  if (typeof description !== 'string' || description === '') {
    return { valid: false, reason: 'frontmatter 缺少 description' };
  }
  for (const key of BOOL_KEYS) {
    const value = values.get(key);
    if (value !== undefined && !BOOL_VALUES.has(value.toLowerCase())) {
      return { valid: false, reason: `布尔键 ${key} 取值非法` };
    }
  }
  return { valid: true, name, description };
}

// ── 技能候选列举（运行时有效性镜像：非法件天然不在可选面内）───────────────
// 只扫 skills 根直属目录层——平铺 <name>.md 文件与嵌套目录不入候选；目录名须为合法
// 技能名、根直属 SKILL.md 存在且 frontmatter 校验通过才收录。按 name 排序（码元序，确定性）。
export function listSkillCandidates(dshHome) {
  const skillsRoot = join(dshHome, 'skills');
  let dirents;
  try {
    dirents = readdirSync(skillsRoot, { withFileTypes: true });
  } catch {
    return []; // skills 根不存在或不可读 → 空候选
  }
  const candidates = [];
  for (const entry of dirents) {
    if (!entry.isDirectory() || !SKILL_NAME_RE.test(entry.name)) continue;
    const skillMdPath = join(skillsRoot, entry.name, 'SKILL.md');
    if (!isFile(skillMdPath)) continue;
    let parsed;
    try {
      parsed = parseSkillFrontmatter(readFileSync(skillMdPath, 'utf8'));
    } catch {
      continue; // 读取失败视同校验不通过（保守侧）
    }
    if (!parsed.valid) continue;
    candidates.push({ name: entry.name, description: parsed.description ?? '' });
  }
  candidates.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return candidates;
}

// ── 技能目录判型解析（三态：未命中走候选引导 / 命中但不可提交给原因 / 通过）─
export function resolveSkillDir(dshHome, target) {
  // 非法形态（非字符串、空串、非 kebab）与目录不存在同按未命中处理，不报技术性错误
  if (typeof target !== 'string' || target === '' || !SKILL_NAME_RE.test(target)) {
    return { ok: false, miss: true };
  }
  const dir = join(dshHome, 'skills', target);
  if (!isDirectory(dir)) return { ok: false, miss: true };
  const skillMdPath = join(dir, 'SKILL.md');
  if (!isFile(skillMdPath)) {
    return {
      ok: false,
      miss: false,
      reason:
        '技能目录缺根直属 SKILL.md（平铺 <name>.md 形态暂不支持提交，请整理为 <name>/SKILL.md 目录形态）',
    };
  }
  let parsed;
  try {
    parsed = parseSkillFrontmatter(readFileSync(skillMdPath, 'utf8'));
  } catch {
    parsed = { valid: false, reason: 'SKILL.md 不可读' };
  }
  if (!parsed.valid) {
    return { ok: false, miss: false, reason: `${parsed.reason}，运行时不会装载该技能，无法提交` };
  }
  return { ok: true, dir, frontmatter: { name: parsed.name, description: parsed.description } };
}

// ── 提交元数据装配（服务端技能分支字段契约；违规抛中文 Error）───────────────
// 展示信息省略语义：displayName 仅显式提供时发送（省略 = 服务端保留既有值，不默认填充——
// 避免幂等重提把富展示信息重置为裸名）；description 显式提供优先，缺省回落 frontmatter 值
// 并截断。
export function assembleSkillSubmitFields({ packed, frontmatter, meta }) {
  const m = meta ?? {};
  const { origin, upstreamRepo } = resolveOrigin(m);
  const fields = { type: 'skill', name: packed.skillName, origin };
  if (upstreamRepo !== undefined) fields.upstreamRepo = upstreamRepo;
  const displayName = explicitText(m.displayName, 128, 'displayName');
  if (displayName !== undefined) fields.displayName = displayName;
  const description =
    explicitText(m.description, 1024, 'description') ?? autoText(frontmatter?.description, 1024);
  if (description !== undefined) fields.description = description;
  const upstreamVersion = explicitText(m.upstreamVersion, 64, 'upstreamVersion');
  if (upstreamVersion !== undefined) fields.upstreamVersion = upstreamVersion;
  const license = explicitText(m.license, 128, 'license');
  if (license !== undefined) fields.license = license;
  return fields;
}

// ── 技能提交事务（打包 → 装配 → 上传；失败不抛出，返回中文引导）──────────────
export async function submitSkill({ serverUrl, token, skillDir, frontmatter, meta }) {
  let packed;
  try {
    packed = packSkillDir(skillDir);
  } catch (err) {
    return { ok: false, message: `打包失败：${err instanceof Error ? err.message : String(err)}` };
  }
  let fields;
  try {
    fields = assembleSkillSubmitFields({ packed, frontmatter, meta });
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
  const res = await postSubmit({
    serverUrl,
    token,
    fields,
    fileName: `${packed.skillName}.tar`,
    tarBuffer: packed.tarBuffer,
  });
  if (!res.ok) return res;
  const parsed = res.parsed;
  return {
    ok: true,
    value: {
      name: parsed?.name ?? packed.skillName,
      version: parsed?.version,
      status: parsed?.status,
      sha256: parsed?.sha256 ?? packed.sha256,
      size: parsed?.size ?? packed.tarBuffer.length,
      ...(parsed?.idempotent ? { idempotent: true } : {}),
    },
  };
}
