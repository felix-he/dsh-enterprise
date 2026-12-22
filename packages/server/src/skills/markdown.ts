/**
 * @file SKILL.md 阅读投影
 * @desc 顶层值按 YAML 键序进入 properties：标量转显示文本，数组与对象为单行 JSON。
 *   专家包内技能与技能详情共用这一投影。
 * @author felix-he
 */
import { parse as parseYaml } from 'yaml';

export interface SkillMarkdownProperty {
  key: string;
  value: string;
}

/** frontmatter 顶层值进入 properties：标量转显示文本，数组与对象为单行 JSON */
export function formatSkillPropertyValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') return value;
  if (value instanceof Date) return value.toISOString();
  return JSON.stringify(value);
}

export function propertiesFromRecord(rec: Record<string, unknown>): SkillMarkdownProperty[] {
  const properties: SkillMarkdownProperty[] = [];
  for (const key of Object.keys(rec)) {
    properties.push({ key, value: formatSkillPropertyValue(rec[key]) });
  }
  return properties;
}

/** YAML 无法解析或顶层不是对象时返回空数组，调用方仍可展示正文 */
export function propertiesFromFrontmatter(frontmatter: string): SkillMarkdownProperty[] {
  let meta: unknown;
  try {
    meta = parseYaml(frontmatter);
  } catch {
    return [];
  }
  if (typeof meta !== 'object' || meta === null || Array.isArray(meta)) return [];
  return propertiesFromRecord(meta as Record<string, unknown>);
}
