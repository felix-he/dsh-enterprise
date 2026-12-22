/**
 * @file desktop cordis.patch.yml 扁平解析与渲染（ADR-013）
 * @desc 读入时剥遗留 DSH-ENTERPRISE BLOCK，块内行并入 entryLines；**写出永不**输出标记行。
 *
 * 支持的 YAML 子集（与 Cordis loader patch 形态一致）：
 * - 顶格 `- id:` / `- insert:` 条目；`insert` 子项为四空格缩进的 `- id` / `name`
 * - 写出时标量经 `yamlScalar` 转义；`!!js` 等用户/官方字面量读入时原样保留
 *
 * 写 patch 顺序契约：`applyEnterpriseDesktopPatch`（trim + suite）→ `applyModelProfileToPatch`（模型 id）
 * → 云 home `applyCloudHomeWorkspaceControllerPatch`（workspace-controller）
 * → `applyCloudHomeMnemonPatch`（mnemon remoteAccess）。
 * `agent-default-model` 仅 model 步写入；企业步不写、不裁剪该 id。
 * @author felix-he
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

export const STANDARD_HEADER = [
  '# Your patch layer for this dsh profile, applied after every bundle layer:',
  '# a top-level YAML array of loader patch entries (id-targeted config',
  '# overrides, disables, and insert lists; `!!js` expressions allowed).',
];

const BEGIN_RE = /^# ---- DSH-ENTERPRISE BLOCK: (.+) BEGIN ----$/;
const END_RE = /^# ---- DSH-ENTERPRISE BLOCK: (.+) END ----$/;
const TRIM_BLOCK_ID_RE = /^trim:v/;

export interface PatchFileState {
  headerLines: string[];
  entryLines: string[];
  prologueOk: boolean;
  hadLegacyBlocks: boolean;
  /** 遗留 `trim:v*` 块体原文（仅供摘除已下线的裁剪 id） */
  legacyTrimBlockBodies: string[];
  /** 首个标记块之前的条目行（区分用户区与遗留 trim 块重复 id） */
  userOnlyLines: string[];
}

export const normalizePatchLines = (lines: string[]): string =>
  lines
    .map((l) => l.trim())
    .filter((l) => l !== '')
    .join('\n');

/**
 * 解析 patch 原文：标记块内行并入 entryLines，标记行丢弃
 * @param raw 文件原文
 */
export function parsePatchFile(raw: string): PatchFileState {
  const normalized = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const firstNonEmpty = lines.find((l) => l.trim() !== '') ?? '';
  const prologueOk =
    firstNonEmpty.startsWith('#') ||
    firstNonEmpty.startsWith('- ') ||
    firstNonEmpty.startsWith('[');

  const headerLines: string[] = [];
  const entryLines: string[] = [];
  const legacyTrimBlockBodies: string[] = [];
  const userOnlyLines: string[] = [];
  let currentBlock: string | null = null;
  let currentTrimBody: string[] | null = null;
  let hadLegacyBlocks = false;
  let inHeader = true;
  let seenLegacyBlock = false;

  for (const line of lines) {
    const beginM = BEGIN_RE.exec(line);
    if (beginM) {
      seenLegacyBlock = true;
      hadLegacyBlocks = true;
      currentBlock = beginM[1] ?? '';
      currentTrimBody = TRIM_BLOCK_ID_RE.test(currentBlock) ? [] : null;
      inHeader = false;
      continue;
    }
    if (END_RE.test(line)) {
      if (currentTrimBody) {
        legacyTrimBlockBodies.push(currentTrimBody.join('\n'));
      }
      currentBlock = null;
      currentTrimBody = null;
      hadLegacyBlocks = true;
      continue;
    }
    if (currentBlock) {
      currentTrimBody?.push(line);
      entryLines.push(line);
      continue;
    }

    const isEmpty = line.trim() === '';
    if (inHeader) {
      if (line.startsWith('#')) {
        headerLines.push(line);
        continue;
      }
      if (isEmpty) continue;
      if (line.startsWith('- ') || line.startsWith('[')) {
        inHeader = false;
      } else {
        continue;
      }
    }
    if (isEmpty) {
      entryLines.push(line);
      continue;
    }
    if (line.trim() === '[]') continue;
    entryLines.push(line);
    if (!seenLegacyBlock) userOnlyLines.push(line);
  }
  return {
    headerLines,
    entryLines,
    prologueOk,
    hadLegacyBlocks,
    legacyTrimBlockBodies,
    userOnlyLines,
  };
}

/**
 * 渲染扁平原数组 patch（LF 结尾）
 * @param state 解析态
 */
export function renderPatchFile(state: PatchFileState): string {
  const header =
    state.headerLines.length > 0 && state.headerLines.some((l) => l.startsWith('#'))
      ? state.headerLines
      : STANDARD_HEADER;
  const body = state.entryLines.join('\n').replace(/^\n+|\n+$/g, '');
  const empty = body === '';
  const parts = [header.join('\n'), empty ? '[]' : body];
  return parts.filter((s) => s !== '').join('\n') + '\n';
}

export function readPatchFile(path: string): PatchFileState {
  return parsePatchFile(existsSync(path) ? readFileSync(path, 'utf8') : '');
}

export function writePatchFile(path: string, state: PatchFileState): void {
  writeFileSync(path, renderPatchFile(state), 'utf8');
}
