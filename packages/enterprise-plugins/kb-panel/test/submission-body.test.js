/**
 * @file 投稿预览正文拆分
 * @desc 文首 YAML 不得进入 Markdown，否则收尾 `---` 会把字段收成 setext 标题。
 * @author felix-he
 */
import { describe, expect, it } from 'vitest';
import { stripLeadingFrontmatter } from '../src/submission-body.js';

const SAMPLE = `---
type: reference
created: 2026-11-20
project: DSH企业版v1
tags: [reference, dsh-enterprise, 知识库]
---

# 企业知识库使用指南

正文。
`;

describe('stripLeadingFrontmatter', () => {
  it('去掉文首 YAML，正文从标题开始', () => {
    expect(stripLeadingFrontmatter(SAMPLE)).toBe('# 企业知识库使用指南\n\n正文。\n');
  });

  it('无 frontmatter 时原样返回', () => {
    expect(stripLeadingFrontmatter('# 仅正文\n')).toBe('# 仅正文\n');
  });

  it('未闭合的分隔行不裁切', () => {
    const raw = '---\ntype: reference\n\n# 标题\n';
    expect(stripLeadingFrontmatter(raw)).toBe(raw);
  });
});
