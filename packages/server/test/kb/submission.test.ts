// 投稿：建议路径纪律 + 收件落盘
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  readSubmissionBody,
  submissionBodyAbs,
  submissionStorageKey,
  writeSubmissionBody,
} from '../../src/kb/inbox-store.js';
import { KbPathError } from '../../src/kb/store.js';
import { assertSuggestedPath } from '../../src/kb/write-path.js';

const VAULT = 'inbox-v';

beforeEach(() => {
  process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'kb-inbox-'));
});

afterEach(() => {
  const dir = process.env.DATA_DIR;
  if (dir) rmSync(dir, { recursive: true, force: true });
  delete process.env.DATA_DIR;
});

describe('assertSuggestedPath', () => {
  it('允许无 .md 后缀；拒绝 .obsidian', () => {
    expect(() => assertSuggestedPath('草稿/笔记')).not.toThrow();
    expect(() => assertSuggestedPath('.obsidian/x')).toThrow(KbPathError);
  });
});

describe('inbox-store', () => {
  it('storage_key 与磁盘路径一致', async () => {
    const id = '00000000-0000-7000-8000-000000000001';
    const key = submissionStorageKey(VAULT, id);
    expect(key).toBe(`kb-inbox/${VAULT}/${id}/body`);
    const data = Buffer.from('# 投稿\n', 'utf8');
    await writeSubmissionBody(key, data);
    const round = await readSubmissionBody(key);
    expect(round.equals(data)).toBe(true);
    expect(submissionBodyAbs(key)).toContain(join('kb-inbox', VAULT, id, 'body'));
    expect(createHash('sha256').update(round).digest('hex')).toBe(
      createHash('sha256').update(data).digest('hex'),
    );
  });
});
