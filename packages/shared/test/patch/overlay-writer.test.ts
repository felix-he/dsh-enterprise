import { readFileSync, writeFileSync } from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  parseOverlayContent,
  renderOverlayContent,
  STANDARD_HEADER,
} from '../../src/patch/overlay-writer.js';
import { parsePatchFile, renderPatchFile } from '../../src/patch/patch-file.js';

let target = '';

afterEach(() => {
  if (target) {
    rmSync(join(target, '..'), { recursive: true, force: true });
    target = '';
  }
});

describe('patch-file / overlay 门面', () => {
  it('扁平条目往返', () => {
    const raw = `${STANDARD_HEADER.join('\n')}\n- id: timer\n  disabled: true\n`;
    const state = parseOverlayContent(raw);
    expect(renderOverlayContent(state)).toBe(raw);
    expect(state.blocks.size).toBe(0);
  });

  it('读入遗留块时并入 entryLines', () => {
    const raw = [
      ...STANDARD_HEADER,
      '- id: timer',
      '  disabled: true',
      '# ---- DSH-ENTERPRISE BLOCK: trim:v1 BEGIN ----',
      '- id: ent-only',
      '  disabled: true',
      '# ---- DSH-ENTERPRISE BLOCK: trim:v1 END ----',
    ].join('\n');
    const parsed = parsePatchFile(raw);
    expect(parsed.hadLegacyBlocks).toBe(true);
    expect(parsed.entryLines.join('\n')).toContain('ent-only');
    expect(renderPatchFile(parsed).includes('DSH-ENTERPRISE BLOCK')).toBe(false);
  });

  it('自愈 BOM 与垃圾 prologue 行', () => {
    const dir = mkdtempSync(join(tmpdir(), 'patch-heal-'));
    target = join(dir, 'cordis.patch.yml');
    writeFileSync(target, '\uFEFFgarbage: [\n- id: timer\n  disabled: true\n', 'utf8');
    const parsed = parsePatchFile(readFileSync(target, 'utf8'));
    const out = renderPatchFile({
      ...parsed,
      headerLines: [...STANDARD_HEADER],
    });
    expect(out.startsWith('# Your patch layer')).toBe(true);
    expect(out.includes('garbage')).toBe(false);
    expect(out.includes('- id: timer')).toBe(true);
  });
});
