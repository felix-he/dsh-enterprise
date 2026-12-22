// package-ingest 单测：zip 解包安全体检（zip-slip 四形态 / 符号链接 / NUL / 空段 / 超长）+
// 解压炸弹防护（累计字节 / entry 数）+ 失败清理 + resolveVaultRoot 单层下钻判定
// fixture 纪律：合成 zip（fflate 现场打包，允许任意 entry 名构造恶意样本）程序化生成于 os.tmpdir()，
// beforeEach 建 / afterEach 删（工程红线「KB 内容不进发行物/客户端」：真实 vault 内容不进 repo）
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipSync, type Zippable } from 'fflate';
import { extractZipPackage, resolveVaultRoot } from '../../src/kb/package-ingest.js';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'kb-pkg-test-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const LIMITS = { maxBytes: 1024 * 1024, maxEntries: 100 };

function zip(entries: Zippable): Buffer {
  return Buffer.from(zipSync(entries));
}

describe('extractZipPackage 解包与安全体检', () => {
  it('正常解包：中文文件名与子目录，内容按字节还原，目录 entry 跳过', async () => {
    const dest = join(dir, 'out');
    const md = '# 索引-总览\n\n示例科技知识库正文（含中文标点与「引号」）。';
    await extractZipPackage(
      zip({
        '索引-总览.md': Buffer.from(md, 'utf8'),
        // 嵌套对象形态：fflate 额外生成 '30-技术能力/' 目录 entry（应跳过不落盘为文件）
        '30-技术能力': { '能力-视觉质检.md': Buffer.from('# 能力-视觉质检\n正文。', 'utf8') },
        assets: { '示例产线图.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]) },
      }),
      dest,
      LIMITS,
    );
    expect(readFileSync(join(dest, '索引-总览.md'), 'utf8')).toBe(md);
    expect(readFileSync(join(dest, '30-技术能力', '能力-视觉质检.md'), 'utf8')).toBe(
      '# 能力-视觉质检\n正文。',
    );
    expect(existsSync(join(dest, 'assets', '示例产线图.png'))).toBe(true);
    expect(new Set(readdirSync(dest))).toEqual(new Set(['索引-总览.md', '30-技术能力', 'assets']));
  });

  it.each([
    '../evil.md', // 穿越段
    '/evil.md', // 绝对路径
    'a\\b.md', // 反斜杠（Windows 风格）
    'c:/evil.md', // 盘符
    'dir/../../evil.md', // 深层穿越段
  ])('zip-slip 拒绝 %s 且解包目录不残留', async (name) => {
    const dest = join(dir, 'out');
    await expect(
      extractZipPackage(zip({ [name]: Buffer.from('# 恶意内容', 'utf8') }), dest, LIMITS),
    ).rejects.toThrow('invalid_entry');
    expect(existsSync(dest)).toBe(false);
  });

  it.each(['a\0b.md', 'a//b.md', 'a/./b.md', 'a/..md/..', `${'a'.repeat(600)}.md`])(
    'entry 名违规（NUL / 空段 / 规整段 / 超长）拒绝 %j 且不残留',
    async (name) => {
      const dest = join(dir, 'out');
      await expect(
        extractZipPackage(zip({ [name]: Buffer.from('x', 'utf8') }), dest, LIMITS),
      ).rejects.toThrow('invalid_entry');
      expect(existsSync(dest)).toBe(false);
    },
  );

  it('符号链接形态 entry 拒绝（unix mode 0o120000 高位）', async () => {
    const dest = join(dir, 'out');
    await expect(
      extractZipPackage(
        zip({ '链接.md': [Buffer.from('# x', 'utf8'), { os: 3, attrs: 0o120777 << 16 }] }),
        dest,
        LIMITS,
      ),
    ).rejects.toThrow('invalid_entry');
    expect(existsSync(dest)).toBe(false);
  });

  it('单个 entry 声明尺寸超限 → package_too_large 且清理', async () => {
    const dest = join(dir, 'out');
    await expect(
      extractZipPackage(zip({ 'a.md': Buffer.alloc(2000, 7) }), dest, {
        ...LIMITS,
        maxBytes: 1024,
      }),
    ).rejects.toThrow('package_too_large');
    expect(existsSync(dest)).toBe(false);
  });

  it('累计跨 entry 字节超限 → package_too_large 且清理', async () => {
    const dest = join(dir, 'out');
    await expect(
      extractZipPackage(zip({ 'a.md': Buffer.alloc(600, 7), 'b.md': Buffer.alloc(600, 7) }), dest, {
        ...LIMITS,
        maxBytes: 1024,
      }),
    ).rejects.toThrow('package_too_large');
    expect(existsSync(dest)).toBe(false);
  });

  it('entry 数超限 → too_many_entries 且清理', async () => {
    const dest = join(dir, 'out');
    const entries: Record<string, Buffer> = {};
    for (let i = 0; i < 5; i++) entries[`f${i}.md`] = Buffer.from('x', 'utf8');
    await expect(
      extractZipPackage(zip(entries), dest, { ...LIMITS, maxEntries: 3 }),
    ).rejects.toThrow('too_many_entries');
    expect(existsSync(dest)).toBe(false);
  });

  it('空 zip（仅目录 entry）解包成功：目录就位且为空', async () => {
    const dest = join(dir, 'out');
    // fflate 嵌套空对象 = 仅生成 'vault-x/' 目录 entry
    await extractZipPackage(zip({ 'vault-x': {} }), dest, LIMITS);
    expect(existsSync(dest)).toBe(true);
    expect(readdirSync(dest)).toEqual([]);
  });

  it('非 zip 内容 → 报错且清理', async () => {
    const dest = join(dir, 'out');
    await expect(
      extractZipPackage(Buffer.from('这不是 zip 包', 'utf8'), dest, LIMITS),
    ).rejects.toThrow();
    expect(existsSync(dest)).toBe(false);
  });
});

describe('resolveVaultRoot 单层下钻判定', () => {
  it('裸内容包（根层散文件 + 子目录）→ 返回原根', async () => {
    const dest = join(dir, 'out');
    await extractZipPackage(
      zip({ 'a.md': Buffer.from('# a', 'utf8'), 'assets/b.png': Buffer.from([1, 2]) }),
      dest,
      LIMITS,
    );
    await expect(resolveVaultRoot(dest)).resolves.toBe(dest);
  });

  it('单层包裹（根层恰一个目录）→ 下钻一层', async () => {
    const dest = join(dir, 'out');
    await extractZipPackage(zip({ 'vault-x/a.md': Buffer.from('# a', 'utf8') }), dest, LIMITS);
    await expect(resolveVaultRoot(dest)).resolves.toBe(join(dest, 'vault-x'));
  });

  it('根层目录 + 散文件 → 不下钻', async () => {
    const dest = join(dir, 'out');
    await extractZipPackage(
      zip({ 'vault-x/a.md': Buffer.from('# a', 'utf8'), 'README.md': Buffer.from('r', 'utf8') }),
      dest,
      LIMITS,
    );
    await expect(resolveVaultRoot(dest)).resolves.toBe(dest);
  });

  it('多个根层目录 → 不下钻（只处理 Windows 右键压缩的单目录形态）', async () => {
    const dest = join(dir, 'out');
    await extractZipPackage(
      zip({
        'vault-x/a.md': Buffer.from('# a', 'utf8'),
        'vault-y/b.md': Buffer.from('# b', 'utf8'),
      }),
      dest,
      LIMITS,
    );
    await expect(resolveVaultRoot(dest)).resolves.toBe(dest);
  });

  it('空解包目录 → 返回原根', async () => {
    const dest = join(dir, 'out');
    await extractZipPackage(zip({ 'vault-x': {} }), dest, LIMITS);
    await expect(resolveVaultRoot(dest)).resolves.toBe(dest);
  });
});
