/**
 * @file patch 顶格条目 id / insert 行级操作
 * @author felix-he
 */
import type { EnterpriseSuiteInsertDecl } from '../desktop/enterprise-sync-snapshot.js';
import { desktopPackageName } from '../desktop/plugin-identity.js';
import { yamlScalar } from './yaml-scalar.js';

const TOP_ID_RE = /^- id: (.+)$/;
/** 块体内下一条顶层 patch 项（行首 `- id:` 或 `- insert:`） */
const TOP_ENTRY_RE = /^- (id: |insert:)/;
const INSERT_CHILD_ID_RE = /^ {4}- id: (.+)$/;

/** 仅删除末个顶格 `- id:` 匹配段（遗留 trim 块在扁平化后通常在用户区之后） */
export function removeLastPatchEntryById(lines: string[], entryId: string): string[] {
  let start = -1;
  let end = -1;
  for (let i = 0; i < lines.length; i++) {
    const m = TOP_ID_RE.exec(lines[i] ?? '');
    if (m && m[1]?.trim() === entryId) {
      start = i;
      end = i + 1;
      while (end < lines.length && !TOP_ENTRY_RE.test(lines[end] ?? '')) {
        end++;
      }
    }
  }
  if (start < 0) return lines;
  return [...lines.slice(0, start), ...lines.slice(end)];
}

/** 仅删除首个顶格 `- id:` 匹配段 */
export function removeFirstPatchEntryById(lines: string[], entryId: string): string[] {
  const out: string[] = [];
  let i = 0;
  let removed = false;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    const m = TOP_ID_RE.exec(line);
    if (!removed && m && m[1]?.trim() === entryId) {
      removed = true;
      i++;
      while (i < lines.length && !TOP_ENTRY_RE.test(lines[i] ?? '')) {
        i++;
      }
      continue;
    }
    out.push(line);
    i++;
  }
  return out;
}

/** 提取首条顶格 `- id:` 匹配段的完整行（含子行） */
export function extractPatchEntryLines(lines: string[], entryId: string): string[] | null {
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    const m = TOP_ID_RE.exec(line);
    if (m && m[1]?.trim() === entryId) {
      const body: string[] = [line];
      i++;
      while (i < lines.length && !TOP_ENTRY_RE.test(lines[i] ?? '')) {
        body.push(lines[i] ?? '');
        i++;
      }
      return body;
    }
    i++;
  }
  return null;
}

export function patchEntryIdInLines(lines: string[], entryId: string): boolean {
  return lines.some((line) => {
    const m = TOP_ID_RE.exec(line);
    return Boolean(m && m[1]?.trim() === entryId);
  });
}

export function removePatchEntryById(lines: string[], entryId: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    const m = TOP_ID_RE.exec(line);
    if (m && m[1]?.trim() === entryId) {
      i++;
      while (i < lines.length && !TOP_ENTRY_RE.test(lines[i] ?? '')) {
        i++;
      }
      continue;
    }
    out.push(line);
    i++;
  }
  return out;
}

/** 删除顶格 `- insert:` 段，其子项含给定 insertId */
export function removePatchInsertByChildId(lines: string[], insertId: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (line === '- insert:') {
      let j = i + 1;
      let matched = false;
      while (j < lines.length && !TOP_ENTRY_RE.test(lines[j] ?? '')) {
        const child = INSERT_CHILD_ID_RE.exec(lines[j] ?? '');
        if (child && child[1]?.trim() === insertId) matched = true;
        j++;
      }
      if (matched) {
        i = j;
        continue;
      }
    }
    out.push(line);
    i++;
  }
  return out;
}

export const renderSuiteInsertEntry = (decl: EnterpriseSuiteInsertDecl): string[] => [
  '- insert:',
  `    - id: ${yamlScalar(decl.insertId)}`,
  `      name: ${yamlScalar(decl.packageName)}`,
];

export function upsertPatchEntryLines(
  lines: string[],
  entryId: string,
  entryBodyLines: string[],
): string[] {
  let next = removePatchEntryById(lines, entryId);
  next = [...next, ...entryBodyLines];
  return next;
}

export function upsertPatchInsert(lines: string[], decl: EnterpriseSuiteInsertDecl): string[] {
  let next = removePatchInsertByChildId(lines, decl.insertId);
  next = [...next, ...renderSuiteInsertEntry(decl)];
  return next;
}

/** 与 suite-mount 历史约定一致 */
export const suiteInsertDeclFromPluginDir = (
  pluginDir: string,
  packageVersion: string,
): EnterpriseSuiteInsertDecl => ({
  pluginDir,
  packageVersion,
  insertId: `${pluginDir}-ent`,
  packageName: desktopPackageName(pluginDir),
});

/** 从 insert 块体（顶格 `- insert:` 起）解析子 id 与 packageName */
export function parseSuiteInsertBlock(body: string): EnterpriseSuiteInsertDecl | null {
  const lines = body.replace(/\r\n/g, '\n').split('\n');
  let insertId: string | null = null;
  let packageName: string | null = null;
  for (const line of lines) {
    const idM = INSERT_CHILD_ID_RE.exec(line);
    if (idM) insertId = idM[1]!.trim();
    const nameM = /^ {6}name: ['"]?(.+?)['"]?$/.exec(line);
    if (nameM) packageName = nameM[1]!.trim();
  }
  if (!insertId || !packageName) return null;
  const localM = /^@local\/(.+)$/.exec(packageName);
  const pluginDir = localM?.[1] ?? insertId.replace(/-ent$/, '');
  return {
    pluginDir,
    packageVersion: '0.0.0',
    insertId,
    packageName,
  };
}
