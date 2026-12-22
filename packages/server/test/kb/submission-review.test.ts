// 投稿审核：路径规范化
import { describe, expect, it } from 'vitest';
import { acceptReviewTargetPath, normalizeReviewTargetPath } from '../../src/kb/write-path.js';

describe('normalizeReviewTargetPath', () => {
  it('显式路径优先并补 .md', () => {
    expect(normalizeReviewTargetPath('草稿/笔记', null)).toBe('草稿/笔记.md');
    expect(normalizeReviewTargetPath(null, 'a/b')).toBe('a/b.md');
    expect(normalizeReviewTargetPath('x.md', 'y/z.md')).toBe('y/z.md');
  });
  it('空路径返回 null', () => {
    expect(normalizeReviewTargetPath(null, null)).toBeNull();
    expect(normalizeReviewTargetPath('  ', '')).toBeNull();
  });
});

describe('acceptReviewTargetPath', () => {
  it('markdown 相对路径可写入', () => {
    expect(acceptReviewTargetPath('60-Reference/指南.md')).toBe(true);
  });

  it('穿越、隐藏段与非 markdown 拒绝，避免被当成新建', () => {
    expect(acceptReviewTargetPath('../秘密.md')).toBe(false);
    expect(acceptReviewTargetPath('.hidden/a.md')).toBe(false);
    expect(acceptReviewTargetPath('图.png')).toBe(false);
  });
});
