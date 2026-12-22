import { describe, expect, it } from 'vitest';
import { buildNameIndex, resolveWikiLink } from '@dsh-enterprise/shared/kb/wikilink';

describe('console wikilink shim', () => {
  it('resolves basename', () => {
    const index = buildNameIndex([{ type: 'md', path: 'a/笔记.md', name: '笔记.md' }]);
    expect(resolveWikiLink(index, '笔记')).toBe('a/笔记.md');
  });
});