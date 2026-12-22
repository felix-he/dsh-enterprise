// wikilink 名称索引与三级解析纯逻辑单测（合成中文脱敏样本，不依赖 react，可独立运行）
import { describe, expect, it } from 'vitest';
import { buildNameIndex, frontmatterTitle, resolveWikiLink } from '../src/resolver.js';

// 合成树（对齐 server scanner KbTreeNode 契约：dir/md 节点、path、title）
const TREE = [
  {
    name: '10-产品',
    path: '10-产品',
    type: 'dir',
    children: [{ name: '概述.md', path: '10-产品/概述.md', type: 'md', title: '产品概述' }],
  },
  {
    name: '30-技术能力',
    path: '30-技术能力',
    type: 'dir',
    children: [
      { name: '能力-视觉质检.md', path: '30-技术能力/能力-视觉质检.md', type: 'md', title: '能力-视觉质检' },
      {
        name: '能力-大模型与智能体.md',
        path: '30-技术能力/能力-大模型与智能体.md',
        type: 'md',
        title: '能力-大模型与智能体',
      },
    ],
  },
  {
    name: '40-方案',
    path: '40-方案',
    type: 'dir',
    children: [
      { name: '指南.md', path: '40-方案/指南.md', type: 'md', title: '方案指南' },
      {
        name: '20-附录',
        path: '40-方案/20-附录',
        type: 'dir',
        children: [{ name: '指南.md', path: '40-方案/20-附录/指南.md', type: 'md', title: '附录指南' }],
      },
    ],
  },
];

describe('buildNameIndex（树 → 名称索引）', () => {
  it('仅索引 md 节点（目录不入索引），深层目录递归覆盖', () => {
    const idx = buildNameIndex(TREE);
    expect(idx.paths.size).toBe(5);
    expect(idx.paths.has('40-方案/20-附录/指南.md')).toBe(true);
    expect(idx.paths.has('40-方案')).toBe(false); // 目录不进索引
    expect(idx.byBasename.get('指南.md')).toEqual(['40-方案/指南.md', '40-方案/20-附录/指南.md']);
  });

  it('空树 / 非法节点 → 空索引，不外抛', () => {
    expect(buildNameIndex([]).paths.size).toBe(0);
    expect(buildNameIndex(undefined).paths.size).toBe(0);
    expect(buildNameIndex(null).paths.size).toBe(0);
    expect(buildNameIndex([null, { type: 'md' }, { type: 'md', path: '' }, { type: 'dir', children: null }]).paths.size).toBe(0);
  });
});

describe('resolveWikiLink 三级解析', () => {
  const idx = buildNameIndex(TREE);

  it('一级：精确相对路径原样命中', () => {
    expect(resolveWikiLink(idx, '30-技术能力/能力-视觉质检.md')).toBe('30-技术能力/能力-视觉质检.md');
  });

  it('一级：不带 .md 的相对路径补 .md 后命中（Obsidian 惯例）', () => {
    expect(resolveWikiLink(idx, '30-技术能力/能力-视觉质检')).toBe('30-技术能力/能力-视觉质检.md');
    expect(resolveWikiLink(idx, '10-产品/概述')).toBe('10-产品/概述.md');
  });

  it('二级：全局唯一文件名命中（短名与带 .md 原名均可）', () => {
    expect(resolveWikiLink(idx, '能力-大模型与智能体')).toBe('30-技术能力/能力-大模型与智能体.md');
    expect(resolveWikiLink(idx, '概述')).toBe('10-产品/概述.md');
    expect(resolveWikiLink(idx, '概述.md')).toBe('10-产品/概述.md');
  });

  it('三级：多义文件名取最短路径', () => {
    expect(resolveWikiLink(idx, '指南')).toBe('40-方案/指南.md');
  });

  it('三级并列段数时取字典序最小（确定性，与服务端 resolveRef 语义一致）', () => {
    const idx2 = buildNameIndex([
      {
        name: 'b',
        path: 'b',
        type: 'dir',
        children: [{ name: '共享文档.md', path: 'b/共享文档.md', type: 'md' }],
      },
      {
        name: 'a',
        path: 'a',
        type: 'dir',
        children: [{ name: '共享文档.md', path: 'a/共享文档.md', type: 'md' }],
      },
    ]);
    expect(resolveWikiLink(idx2, '共享文档')).toBe('a/共享文档.md');
  });

  it('未命中 → null（附件名不在 md 索引 / 不存在 / 空 / 非法输入）', () => {
    expect(resolveWikiLink(idx, '示意图-产线.png')).toBe(null); // 树只含 md：附件引用不命中
    expect(resolveWikiLink(idx, '不存在-文档')).toBe(null);
    expect(resolveWikiLink(idx, '30-技术能力/不存在-文档.md')).toBe(null);
    expect(resolveWikiLink(idx, '')).toBe(null);
    expect(resolveWikiLink(idx, null)).toBe(null);
    expect(resolveWikiLink(idx, 42)).toBe(null);
    expect(resolveWikiLink(null, '概述')).toBe(null);
    expect(resolveWikiLink({ paths: new Set(), byBasename: new Map() }, '概述')).toBe(null);
  });
});

describe('frontmatterTitle（头部 title：frontmatter 优先）', () => {
  it('裸值 / 单双引号值均可提取', () => {
    expect(frontmatterTitle('title: 视觉质检方案\nowner: 甲\n')).toBe('视觉质检方案');
    expect(frontmatterTitle('owner: 甲\ntitle: "带引号标题"\n')).toBe('带引号标题');
    expect(frontmatterTitle("title: '单引号标题'\n")).toBe('单引号标题');
  });

  it('无 title / 相似 key 不误配 / 空值 / 非字符串 → null', () => {
    expect(frontmatterTitle('owner: 甲\n')).toBe(null);
    expect(frontmatterTitle('subtitle: 副标题\ntitlePage: x\n')).toBe(null);
    expect(frontmatterTitle('title:\n')).toBe(null);
    expect(frontmatterTitle('')).toBe(null);
    expect(frontmatterTitle(null)).toBe(null);
  });
});
