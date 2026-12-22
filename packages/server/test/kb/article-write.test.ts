// 按篇写单测：路径纪律 + 索引增量 + readKbDocFile 与 scanVault 口径一致
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { kbIndexes } from '../../src/kb/search-index.js';
import { readKbDocFile, scanVault } from '../../src/kb/scanner.js';
import { vaultDir } from '../../src/kb/store.js';
import { assertWritableRelPath } from '../../src/kb/write-path.js';
import { KbPathError } from '../../src/kb/store.js';

const VAULT = 'article-v';
let dataDir = '';

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'kb-article-'));
  process.env.DATA_DIR = dataDir;
  mkdirSync(vaultDir(VAULT), { recursive: true });
  writeFileSync(join(vaultDir(VAULT), '种子.md'), '# 种子\n\n按篇写检索验证。\n', 'utf8');
  const scanned = await scanVault(VAULT);
  kbIndexes.rebuild(VAULT, scanned.docs);
});

afterEach(() => {
  kbIndexes.remove(VAULT);
  rmSync(dataDir, { recursive: true, force: true });
  delete process.env.DATA_DIR;
});

describe('assertWritableRelPath', () => {
  it('拒绝 .obsidian 与隐藏段', () => {
    expect(() => assertWritableRelPath('.obsidian/x.md', 'doc')).toThrow(KbPathError);
    expect(() => assertWritableRelPath('a/.hidden/x.md', 'doc')).toThrow(KbPathError);
  });
  it('doc 必须 .md；asset 禁止 .md', () => {
    expect(() => assertWritableRelPath('a.txt', 'doc')).toThrow(KbPathError);
    expect(() => assertWritableRelPath('a.md', 'asset')).toThrow(KbPathError);
    expect(() => assertWritableRelPath('assets/x.png', 'asset')).not.toThrow();
  });
});

describe('kbIndexes upsert/remove', () => {
  it('upsert 后 search 命中；remove 后不再命中', () => {
    const doc = {
      path: '新增.md',
      title: '新增',
      frontmatter: null,
      content: '按篇写新增正文，含关键词艾宾浩斯。\n',
      sha256: createHash('sha256').update('# 新增\n').digest('hex'),
      bytes: 10,
    };
    kbIndexes.upsertDoc(VAULT, doc);
    expect(kbIndexes.search(VAULT, '艾宾浩斯', 5).some((h) => h.path === '新增.md')).toBe(true);
    kbIndexes.removeDoc(VAULT, '新增.md');
    expect(kbIndexes.search(VAULT, '艾宾浩斯', 5)).toHaveLength(0);
  });
});

describe('readKbDocFile', () => {
  it('与 scanVault 单篇 sha256 一致', async () => {
    const fromScan = (await scanVault(VAULT)).docs.find((d) => d.path === '种子.md');
    const one = await readKbDocFile(VAULT, '种子.md');
    expect(one).not.toBeNull();
    expect(one!.sha256).toBe(fromScan!.sha256);
    expect(one!.title).toBe('种子');
  });
});
