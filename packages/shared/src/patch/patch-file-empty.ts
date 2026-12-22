/**
 * @file 官方空 patch 形态
 * @author felix-he
 */
import { renderPatchFile, STANDARD_HEADER } from './patch-file.js';

export const officialEmptyDesktopPatchContent = (): string =>
  renderPatchFile({
    headerLines: [...STANDARD_HEADER],
    entryLines: [],
    prologueOk: true,
    hadLegacyBlocks: false,
    legacyTrimBlockBodies: [],
    userOnlyLines: [],
  });
