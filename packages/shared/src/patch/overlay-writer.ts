/**
 * @file 旧 overlay API 门面（ADR-013 后仅解析/渲染薄封装）
 * @desc 新写入走 apply-enterprise-patch；此处 parse/render 映射到扁平 patch-file。
 * @author felix-he
 */
import { existsSync, readFileSync } from 'node:fs';
import {
  parsePatchFile,
  renderPatchFile,
  STANDARD_HEADER,
  type PatchFileState,
} from './patch-file.js';

export { STANDARD_HEADER };

export interface OverlayState {
  headerLines: string[];
  userLines: string[];
  blocks: Map<string, string[]>;
  prologueOk: boolean;
}

export interface WriteResult {
  written: boolean;
  healed: boolean;
}

const toOverlay = (state: PatchFileState): OverlayState => ({
  headerLines: state.headerLines,
  userLines: state.entryLines,
  blocks: new Map(),
  prologueOk: state.prologueOk,
});

const fromOverlay = (state: OverlayState): PatchFileState => ({
  headerLines: state.headerLines,
  entryLines: state.userLines,
  prologueOk: state.prologueOk,
  hadLegacyBlocks: false,
  legacyTrimBlockBodies: [],
  userOnlyLines: [],
});

export function parseOverlayContent(raw: string): OverlayState {
  return toOverlay(parsePatchFile(raw));
}

export function renderOverlayContent(state: OverlayState): string {
  return renderPatchFile(fromOverlay(state));
}

export function readState(path: string): OverlayState {
  return parseOverlayContent(existsSync(path) ? readFileSync(path, 'utf8') : '');
}

/** @deprecated ADR-013：使用 applyEnterpriseDesktopPatch */
export function upsertBlock(..._args: unknown[]): WriteResult {
  void _args;
  throw new Error('upsertBlock 已废止（ADR-013），请使用 applyEnterpriseDesktopPatch');
}

/** @deprecated ADR-013 */
export function removeBlock(..._args: unknown[]): WriteResult {
  void _args;
  throw new Error('removeBlock 已废止（ADR-013）');
}
