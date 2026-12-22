// store 路径安全单测：resolveVaultPath 单点规则（穿越/绝对路径/反斜杠/NUL/符号链接/越界）+ vaultId 约束 + MIME 表 + 附件上限
// fixture 纪律：合成内容程序化生成于 os.tmpdir()，beforeEach 建 / afterEach 删（工程红线「KB 内容不进发行物/客户端」：真实 vault 内容不进 repo）
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import {
  assetMaxBytes,
  KbPathError,
  mimeForPath,
  resolveVaultPath,
  VAULT_ID_RE,
  vaultDir,
} from '../../src/kb/store.js';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'kb-store-test-'));
  process.env.DATA_DIR = dir;
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.DATA_DIR;
});

describe('resolveVaultPath 路径安全', () => {
  it.each([
    '../../etc/passwd', // 穿越段
    '..\\..\\x', // 反斜杠（Windows 风格穿越）
    '/abs', // 绝对路径
    'a/../b', // 中段穿越
    'a\\b', // 反斜杠
    'a\0b', // NUL 字符
    '', // 空串
  ])('拒绝非法相对路径 %s', (rel) => {
    expect(() => resolveVaultPath('demo-v', rel)).toThrow(KbPathError);
  });

  it('拒绝超长相对路径（>512）', () => {
    expect(() => resolveVaultPath('demo-v', 'a'.repeat(513))).toThrow(KbPathError);
  });

  it('拒绝 URL 编码穿越变体（校验发生在解码后字符串上）', () => {
    expect(() => resolveVaultPath('demo-v', decodeURIComponent('%2e%2e/%2e%2e/x'))).toThrow(
      KbPathError,
    );
    expect(() => resolveVaultPath('demo-v', decodeURIComponent('..%2f..%2f.env'))).toThrow(
      KbPathError,
    );
  });

  it.each(['Bad_ID', '..', '-x', 'x!', 'a'.repeat(65)])(
    '非法 vaultId %s 抛 KbPathError',
    (vaultId) => {
      expect(() => resolveVaultPath(vaultId, 'a.md')).toThrow(KbPathError);
      expect(VAULT_ID_RE.test(vaultId)).toBe(false);
    },
  );

  it('合法中文路径放行且结果落在 vault 根内', () => {
    const root = resolve(vaultDir('demo-v'));
    const abs = resolveVaultPath('demo-v', '30-技术能力/能力-视觉质检.md');
    expect(abs.startsWith(root + sep)).toBe(true);
    expect(abs).toBe(join(root, '30-技术能力', '能力-视觉质检.md'));
  });

  it('不存在的合法路径放行（404 语义交由调用方）', () => {
    const root = resolve(vaultDir('demo-v'));
    expect(resolveVaultPath('demo-v', '不存在.md')).toBe(join(root, '不存在.md'));
  });

  it('拒绝符号链接（本机无法创建 symlink 时跳过）', () => {
    const root = resolve(vaultDir('demo-v'));
    mkdirSync(root, { recursive: true });
    const target = join(root, '真身.md');
    writeFileSync(target, '示例内容', 'utf8');
    const link = join(root, '链接.md');
    try {
      symlinkSync(target, link, 'file');
    } catch (err) {
      console.warn(
        `跳过符号链接断言（本机无法创建 symlink：${(err as NodeJS.ErrnoException).code}）`,
      );
      return;
    }
    expect(() => resolveVaultPath('demo-v', '链接.md')).toThrow(KbPathError);
  });
});

describe('mimeForPath / assetMaxBytes', () => {
  it('MIME 表按扩展名（大小写不敏感，未知回退 octet-stream）', () => {
    expect(mimeForPath('assets/示例产线图.PNG')).toBe('image/png');
    expect(mimeForPath('a.jpg')).toBe('image/jpeg');
    expect(mimeForPath('b.JPEG')).toBe('image/jpeg');
    expect(mimeForPath('c.svg')).toBe('image/svg+xml');
    expect(mimeForPath('d.pdf')).toBe('application/pdf');
    expect(mimeForPath('e.md')).toBe('text/markdown; charset=utf-8');
    expect(mimeForPath('f.txt')).toBe('text/plain; charset=utf-8');
    expect(mimeForPath('g.unknown')).toBe('application/octet-stream');
    expect(mimeForPath('noext')).toBe('application/octet-stream');
  });

  it('assetMaxBytes 默认 50MB，可选参数覆盖', () => {
    expect(assetMaxBytes()).toBe(50 * 1024 * 1024);
    expect(assetMaxBytes(1024)).toBe(1024);
  });
});
