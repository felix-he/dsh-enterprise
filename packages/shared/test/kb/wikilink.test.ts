import { describe, expect, it } from 'vitest';
import { buildNameIndex, resolveWikiLink } from '../../src/kb/wikilink.js';
import { findBacklinks } from '../../src/kb/backlinks.js';

const tree = [
  {
    type: 'md',
    path: '甲/笔记-a.md',
    name: '笔记-a.md',
  },
  {
    type: 'md',
    path: '乙/笔记-b.md',
    name: '笔记-b.md',
  },
  {
    type: 'md',
    path: '索引.md',
    name: '索引.md',
  },
];

describe('resolveWikiLink', () => {
  const index = buildNameIndex(tree);
  it('补 .md 与最短路径', () => {
    expect(resolveWikiLink(index, '笔记-a')).toBe('甲/笔记-a.md');
    expect(resolveWikiLink(index, '甲/笔记-a')).toBe('甲/笔记-a.md');
  });
});

describe('findBacklinks', () => {
  it('命中指向旧路径的 wikilink', () => {
    const hits = findBacklinks(
      [
        { path: '索引.md', content: '见 [[甲/笔记-a]] 与 [[笔记-b|显示]]。\n' },
        { path: '甲/笔记-a.md', content: '自链无入链。\n' },
      ],
      tree,
      '甲/笔记-a.md',
    );
    expect(hits).toHaveLength(1);
    expect(hits[0]!.fromPath).toBe('索引.md');
    expect(hits[0]!.raw).toBe('[[甲/笔记-a]]');
  });
});
