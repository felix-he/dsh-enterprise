/**
 * @file 技能正文标题目录
 * @desc 围栏外 ATX 标题进入目录，围栏内与四级标题不进入。
 * @author TraeCode
 */
import { describe, expect, it } from 'vitest';

import {
  alignHeadingScrollTop,
  extractSkillOutline,
} from '../../../src/components/common/skill-outline';

describe('alignHeadingScrollTop', () => {
  it('标题停在阅读区上沿之下，并留出空隙', () => {
    expect(alignHeadingScrollTop(100, 200, 350, 16, 24)).toBe(210);
  });
});

describe('extractSkillOutline', () => {
  it('按级别收集一至三级标题并去掉收尾井号', () => {
    const items = extractSkillOutline('# 总览\n\n## 0. 基本规则 ##\n\n### 细则\n');
    expect(items.map((item) => [item.depth, item.text, item.id])).toEqual([
      [1, '总览', 'skill-h-总览'],
      [2, '0. 基本规则', 'skill-h-0-基本规则'],
      [3, '细则', 'skill-h-细则'],
    ]);
  });

  it('代码围栏和四级标题不进入目录', () => {
    const items = extractSkillOutline('```\n# 不是标题\n```\n\n#### 太深\n\n## 正文\n');
    expect(items.map((item) => item.text)).toEqual(['正文']);
  });

  it('同名标题的锚点依次加后缀', () => {
    const items = extractSkillOutline('## 规则\n\n## 规则\n');
    expect(items.map((item) => item.id)).toEqual(['skill-h-规则', 'skill-h-规则-1']);
  });
});
