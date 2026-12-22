/**
 * @file 按钮尺寸类名契约
 * @desc 文字尺寸自带水平内边距；图标尺寸只有宽高。base 不得再带 px，否则固定宽图标按钮的内容区会小于图标
 * @author felix-he
 */
import { describe, expect, it } from 'vitest';

import { buttonVariants } from '../../../src/components/ui/button';
import { cn } from '../../../src/lib/utils';

function classes(size: 'default' | 'sm' | 'xs' | 'icon' | 'iconXs'): string {
  return cn(buttonVariants({ size }));
}

describe('buttonVariants 水平内边距', () => {
  it('文字尺寸保留各自的水平内边距', () => {
    expect(classes('default')).toContain('px-3');
    expect(classes('sm')).toContain('px-2.5');
    expect(classes('xs')).toContain('px-2');
  });

  it('图标尺寸只有宽高，没有水平内边距', () => {
    const icon = classes('icon');
    const iconXs = classes('iconXs');
    expect(icon).toContain('h-8');
    expect(icon).toContain('w-8');
    expect(iconXs).toContain('h-7');
    expect(iconXs).toContain('w-7');
    expect(icon).not.toMatch(/\bpx-/);
    expect(iconXs).not.toMatch(/\bpx-/);
  });
});
