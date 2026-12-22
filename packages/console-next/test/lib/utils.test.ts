/**
 * @file 类名合并单测
 * @desc 覆盖自定义字号与文字色共存（不互相覆盖）、同类字号之间仍按后者生效
 * @author TraeCode
 */
import { describe, expect, it } from 'vitest';

import { cn } from '../../src/lib/utils';

describe('cn', () => {
  it('自定义字号与文字色共存', () => {
    expect(cn('text-metric font-semibold', 'text-danger')).toBe(
      'text-metric font-semibold text-danger',
    );
    expect(cn('text-title', 'text-warn')).toBe('text-title text-warn');
  });

  it('字号之间仍按后者生效', () => {
    expect(cn('text-sm', 'text-meta')).toBe('text-meta');
    expect(cn('text-title', 'text-xs')).toBe('text-xs');
  });
});
