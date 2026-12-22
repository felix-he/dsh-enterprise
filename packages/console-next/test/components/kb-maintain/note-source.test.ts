import { describe, expect, it } from 'vitest';
import { splitNoteSource } from '../../../src/components/kb-maintain/note-source';

describe('splitNoteSource', () => {
  it('剥离 frontmatter，标题取 H1', () => {
    const parts = splitNoteSource('---\ntags:\n  - a\n---\n\n# 标题\n\n- 一项\n');
    expect(parts.frontmatter).toContain('tags:');
    expect(parts.body.startsWith('# 标题')).toBe(true);
    expect(parts.title).toBe('标题');
  });
});
