/**
 * @file 云 home 记忆插件 remoteAccess patch
 * @desc 浏览器以非回环主机打开时记忆插件视为远程；profile 覆盖 `remoteAccess: trusted-host` 放开管理闸，不拷贝 insert 块。
 * @author felix-he
 */
import { extractPatchEntryLines, removePatchEntryById } from '../patch/patch-entry.js';
import { parsePatchFile, renderPatchFile } from '../patch/patch-file.js';
import { yamlScalar } from '../patch/yaml-scalar.js';

export const MNEMON_PATCH_ID = 'mnemon';
export const MNEMON_PACKAGE_NAME = 'dsh-mnemon';
export const MNEMON_REMOTE_ACCESS = 'trusted-host';

const MNEMON_REMOTE_ACCESS_LINE = `    remoteAccess: ${yamlScalar(MNEMON_REMOTE_ACCESS)}`;

export function renderCloudHomeMnemonEntry(): string {
  return [
    `- id: ${MNEMON_PATCH_ID}`,
    `  name: ${yamlScalar(MNEMON_PACKAGE_NAME)}`,
    '  config:',
    MNEMON_REMOTE_ACCESS_LINE,
  ].join('\n');
}

/** 在已有 mnemon 条目行内写入或覆盖 config.remoteAccess，其余 config 键原样保留 */
function setMnemonRemoteAccessInEntry(entryLines: string[]): string[] {
  const out = [...entryLines];
  const configIdx = out.findIndex((line) => line === '  config:');
  if (configIdx < 0) {
    return [...out, '  config:', MNEMON_REMOTE_ACCESS_LINE];
  }

  let insertAt = configIdx + 1;
  let remoteIdx = -1;
  for (let i = configIdx + 1; i < out.length; i++) {
    const line = out[i] ?? '';
    if (!/^ {4}/.test(line)) {
      insertAt = i;
      break;
    }
    insertAt = i + 1;
    if (/^ {4}remoteAccess:\s*/.test(line)) {
      remoteIdx = i;
    }
  }

  if (remoteIdx >= 0) {
    out[remoteIdx] = MNEMON_REMOTE_ACCESS_LINE;
    return out;
  }
  out.splice(insertAt, 0, MNEMON_REMOTE_ACCESS_LINE);
  return out;
}

/** 云 home 物化：确保有且仅有一条 mnemon 覆盖，且 remoteAccess 为 trusted-host */
export function applyCloudHomeMnemonPatch(patchRaw: string): string {
  const parsed = parsePatchFile(patchRaw);
  const existing = extractPatchEntryLines(parsed.entryLines, MNEMON_PATCH_ID);
  const entryLinesWithoutMnemon = removePatchEntryById(parsed.entryLines, MNEMON_PATCH_ID);

  const mnemonEntryLines = existing
    ? setMnemonRemoteAccessInEntry(existing)
    : renderCloudHomeMnemonEntry().split('\n');

  return renderPatchFile({
    ...parsed,
    entryLines: [...entryLinesWithoutMnemon, ...mnemonEntryLines],
  });
}
