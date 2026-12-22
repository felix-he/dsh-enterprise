/**
 * @file 维护编辑器换行规范化
 * @author felix-he
 */
import { describe, expect, it } from 'vitest';
import { toEditorText } from '../../../src/components/kb-maintain/editor-text';

describe('toEditorText', () => {
  it('CRLF 与单独 CR 收成 LF', () => {
    expect(toEditorText('a\r\nb\rc\n')).toBe('a\nb\nc\n');
  });

  it('已经是 LF 时不变', () => {
    expect(toEditorText('# 标题\n\n正文\n')).toBe('# 标题\n\n正文\n');
  });
});
