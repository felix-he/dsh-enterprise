// search-index 单测：CJK 2-gram 切词、多 token AND 语义、标题/文件名加成、snippet 窗口、limit 截断、空切词
import { describe, expect, it } from 'vitest';
import { cjkTokenize, KbIndexRegistry } from '../../src/kb/search-index.js';
import type { KbDoc } from '../../src/kb/scanner.js';

function mkDoc(
  path: string,
  title: string,
  content: string,
  frontmatter: string | null = null,
): KbDoc {
  return {
    path,
    title,
    frontmatter,
    content,
    sha256: 'f'.repeat(64),
    bytes: Buffer.byteLength(content),
  };
}

function newRegistry(docs: KbDoc[]): KbIndexRegistry {
  const reg = new KbIndexRegistry();
  reg.rebuild('demo-v', docs);
  return reg;
}

const 视觉质检文档 = mkDoc(
  '30-技术能力/能力-视觉质检.md',
  '能力-视觉质检',
  '示例科技产线视觉质检方案：传统 CV 与深度学习双引擎，覆盖缺陷检测与来料分选，检出率基线 99.2%。',
  'tags:\n  - 视觉\n',
);

const 通用方案文档 = mkDoc(
  '40-方案/通用质检方案.md',
  '通用质检方案',
  '本方案描述通用质检流程，视觉质检已在示例科技多个现场落地，含来料检、过程检与出厂检三个环节。',
);

describe('cjkTokenize 切词', () => {
  it('CJK 2-gram 滑窗与单字回退', () => {
    expect(cjkTokenize('视觉质检')).toEqual(['视觉', '觉质', '质检']);
    expect(cjkTokenize('单')).toEqual(['单']);
  });

  it('ASCII 词小写化并与 CJK 段切分', () => {
    expect(cjkTokenize('Edge AI 边缘')).toEqual(['edge', 'ai', '边缘']);
  });

  it('纯符号产出空 token 数组', () => {
    expect(cjkTokenize('！！！')).toEqual([]);
    expect(cjkTokenize('……？？')).toEqual([]);
  });
});

describe('KbIndexRegistry.search', () => {
  it('中文标题命中排序第一（score 含标题/文件名加成）', () => {
    const reg = newRegistry([通用方案文档, 视觉质检文档]);
    const hits = reg.search('demo-v', '视觉质检', 10);
    expect(hits).toHaveLength(2);
    expect(hits[0]!.path).toBe('30-技术能力/能力-视觉质检.md');
    expect(hits[0]!.score).toBeGreaterThan(hits[1]!.score);
    // 基分 1000 + 标题加成 100 + 文件名加成 50（命中序号降权在个位数量级内）
    expect(hits[0]!.score).toBeGreaterThan(1100);
    // 溯源字段随命中下发
    expect(hits[0]!.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(hits[0]!.bytes).toBeGreaterThan(0);
  });

  it('仅正文命中的词可检出', () => {
    const reg = newRegistry([视觉质检文档, 通用方案文档]);
    const hits = reg.search('demo-v', '出厂检', 10);
    expect(hits.map((h) => h.path)).toEqual(['40-方案/通用质检方案.md']);
  });

  it('frontmatter 中的词参与检索（tags 命中）', () => {
    const reg = newRegistry([视觉质检文档, 通用方案文档]);
    const hits = reg.search('demo-v', 'tags', 10);
    expect(hits.map((h) => h.path)).toEqual(['30-技术能力/能力-视觉质检.md']);
  });

  it('多 token AND：两词同文档命中，只含其一不命中', () => {
    const 双词 = mkDoc(
      '10-方案/边缘检测.md',
      '边缘检测方案',
      '边缘计算与缺陷检测结合：低延迟闭环与车间网关协同。',
    );
    const 单词 = mkDoc('10-方案/边缘部署.md', '边缘部署方案', '边缘节点部署注意事项与网络要求。');
    const reg = newRegistry([双词, 单词]);
    expect(reg.search('demo-v', '边缘 检测', 10).map((h) => h.path)).toEqual([
      '10-方案/边缘检测.md',
    ]);
  });

  it('snippet 含命中词、窗口 ±50 字且 ≤120 字、边界以 … 标记', () => {
    const content =
      '这是一段较长的引言文字，用于把命中词推到正文中部位置。'.repeat(3) +
      '视觉质检命中锚点' +
      '结尾填充文本，用于验证窗口右边界截断。'.repeat(3);
    const doc = mkDoc('50-案例/质检案例.md', '质检案例', content);
    const reg = newRegistry([doc]);
    const hits = reg.search('demo-v', '视觉质检', 10);
    expect(hits).toHaveLength(1);
    const snippet = hits[0]!.snippet;
    expect(snippet.includes('视觉') || snippet.includes('觉质') || snippet.includes('质检')).toBe(
      true,
    );
    expect(snippet.length).toBeLessThanOrEqual(120);
    expect(snippet.startsWith('…')).toBe(true); // 命中在正文中部 → 左越界
    expect(snippet.endsWith('…')).toBe(true); // 右越界
  });

  it('limit 截断', () => {
    const 案例 = mkDoc(
      '50-案例/质检案例.md',
      '质检案例',
      '现场质检案例：外观质检与视觉抽检实践汇总。',
    );
    const reg = newRegistry([视觉质检文档, 通用方案文档, 案例]);
    expect(reg.search('demo-v', '质检', 2)).toHaveLength(2);
    expect(reg.search('demo-v', '质检', 10)).toHaveLength(3);
  });

  it('纯符号 query（切词后为空）返回空', () => {
    const reg = newRegistry([视觉质检文档]);
    expect(reg.search('demo-v', '！！！……', 10)).toEqual([]);
  });

  it('未装载 vault 返回空', () => {
    const reg = new KbIndexRegistry();
    expect(reg.search('no-such-vault', '视觉', 10)).toEqual([]);
  });
});
