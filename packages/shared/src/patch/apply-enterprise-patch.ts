/**
 * @file 企业 desktop patch 按 id 写入（ADR-013）
 * @author felix-he
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { TrimProfile } from '../artifact/builder.js';
import type { EnterpriseSuiteInsertDecl } from '../desktop/enterprise-sync-snapshot.js';
import {
  normalizePatchLines,
  parsePatchFile,
  readPatchFile,
  renderPatchFile,
  STANDARD_HEADER,
  type PatchFileState,
} from './patch-file.js';
import {
  extractPatchEntryLines,
  patchEntryIdInLines,
  removePatchEntryById,
  removePatchInsertByChildId,
  renderSuiteInsertEntry,
} from './patch-entry.js';
import { renderPatchEntry, resolveTrimPatches } from './trim-patch-render.js';
import { parseTrimBlockEntries } from './trim-patch-parse.js';

export interface ApplyEnterpriseDesktopPatchInput {
  trim: TrimProfile;
  suiteInserts: EnterpriseSuiteInsertDecl[];
}

export interface ApplyEnterprisePatchResult {
  written: boolean;
  healed: boolean;
}

const buildNextState = (
  state: PatchFileState,
  input: ApplyEnterpriseDesktopPatchInput,
): PatchFileState => {
  let entryLines = [...state.entryLines];
  const patches = resolveTrimPatches(input.trim);
  const ownedIds = new Set(patches.map((p) => p.id));
  const declaredIds = [...ownedIds];
  for (const id of declaredIds) {
    entryLines = removePatchEntryById(entryLines, id);
  }
  if (state.legacyTrimBlockBodies.length > 0) {
    const userAgentDefault = patchEntryIdInLines(state.userOnlyLines, 'agent-default-model')
      ? extractPatchEntryLines(state.userOnlyLines, 'agent-default-model')
      : null;
    let stripAgentDefaultFromLegacy = false;
    for (const body of state.legacyTrimBlockBodies) {
      for (const entry of parseTrimBlockEntries(body)) {
        if (ownedIds.has(entry.id)) continue;
        if (entry.id === 'agent-default-model') {
          stripAgentDefaultFromLegacy = true;
          continue;
        }
        entryLines = removePatchEntryById(entryLines, entry.id);
      }
    }
    if (stripAgentDefaultFromLegacy) {
      entryLines = removePatchEntryById(entryLines, 'agent-default-model');
      if (userAgentDefault) entryLines.push(...userAgentDefault);
    }
  }
  for (const decl of input.suiteInserts) {
    entryLines = removePatchInsertByChildId(entryLines, decl.insertId);
  }
  for (const p of patches) {
    entryLines.push(...renderPatchEntry(p).split('\n'));
  }
  for (const decl of input.suiteInserts) {
    entryLines.push(...renderSuiteInsertEntry(decl));
  }
  const header =
    state.headerLines.length > 0 && state.headerLines.some((l) => l.startsWith('#'))
      ? state.headerLines
      : [...STANDARD_HEADER];
  return { ...state, headerLines: header, entryLines };
};

/**
 * 按企业登记表写入 patch：trim id + suite insert 子 id；其它 id 不动
 */
export function applyEnterpriseDesktopPatch(
  patchPath: string,
  input: ApplyEnterpriseDesktopPatchInput,
): ApplyEnterprisePatchResult {
  const raw = existsSync(patchPath) ? readFileSync(patchPath, 'utf8') : '';
  const parsed = parsePatchFile(raw);
  const next = buildNextState(parsed, input);
  const nextRaw = renderPatchFile(next);
  const polluted =
    raw.charCodeAt(0) === 0xfeff ||
    raw.includes('\r\n') ||
    !parsed.prologueOk ||
    parsed.hadLegacyBlocks;
  const beforeNorm = normalizePatchLines(parsePatchFile(raw).entryLines);
  const afterNorm = normalizePatchLines(next.entryLines);
  const headerOk = next.headerLines.join('\n') === STANDARD_HEADER.join('\n');
  if (!polluted && beforeNorm === afterNorm && headerOk && !parsed.hadLegacyBlocks) {
    return { written: false, healed: false };
  }
  if (normalizePatchLines(parsePatchFile(nextRaw).entryLines) === afterNorm && nextRaw === raw) {
    return { written: false, healed: polluted };
  }
  writeFileSync(patchPath, nextRaw, 'utf8');
  return { written: true, healed: polluted || parsed.hadLegacyBlocks };
}

/** 内存态：输入现有全文，输出新全文（测试与 model 步复用） */
export function applyEnterpriseDesktopPatchContent(
  patchRaw: string,
  input: ApplyEnterpriseDesktopPatchInput,
): string {
  const next = buildNextState(parsePatchFile(patchRaw), input);
  return renderPatchFile(next);
}

export const applyEnterpriseDesktopPatchFromFile = applyEnterpriseDesktopPatch;

export function mergePatchStateWithEnterprise(
  state: PatchFileState,
  input: ApplyEnterpriseDesktopPatchInput,
): PatchFileState {
  return buildNextState(state, input);
}

export { readPatchFile, renderPatchFile, parsePatchFile };
