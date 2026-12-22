// loader/scanner 单测：copyVault 过滤复制（统计/排除/staging 原子替换/无 md 报错）+ scanVault（frontmatter 剥离/title/sha256/树构建）
// fixture 纪律：合成脱敏中文语料（虚构「示例科技」），程序化生成于 os.tmpdir()，beforeEach 建 / afterEach 删
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { copyVault } from '../../src/kb/loader.js';
import { scanVault, type KbTreeNode } from '../../src/kb/scanner.js';
import { vaultDir, vaultRoot } from '../../src/kb/store.js';

const DOC_质检 = `---
tags:
  - 能力
  - 视觉
aliases:
  - 机器视觉质检
maturity: draft
---

# 能力-视觉质检

示例科技产线视觉质检能力：传统 CV 与深度学习双引擎，覆盖缺陷检测与来料分选，检出率基线 99.2%。

- 关联 [[30-技术能力/能力-边缘部署]]
- 插图 ![[assets/示例产线图.png]]
`;

const DOC_边缘 = `---
tags:
  - 架构
---

# 能力-边缘部署

边缘侧推理网关设计，支撑低延迟产线闭环；部署形态 = 边缘服务器 + 车间网关。
`;

const DOC_无H1 = `---
tags:
  - 索引
---

本篇无一级标题，title 应回退为文件名。正文含「多模态」一词用于正文检索验证。
`;

// 合成 fixture：md + 附件 + 三个排除目录各一个文件 + .gitignore
function buildSource(src: string): void {
  for (const d of ['00-索引', '30-技术能力', 'assets', '.obsidian', 'templates', '原始材料']) {
    mkdirSync(join(src, d), { recursive: true });
  }
  writeFileSync(join(src, '30-技术能力', '能力-视觉质检.md'), DOC_质检, 'utf8');
  writeFileSync(join(src, '30-技术能力', '能力-边缘部署.md'), DOC_边缘, 'utf8');
  writeFileSync(join(src, '00-索引', '索引-总览.md'), DOC_无H1, 'utf8');
  // 假 png（仅头部魔数，内容无关紧要）
  writeFileSync(
    join(src, 'assets', '示例产线图.png'),
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  );
  // 应被过滤的内容（EXCLUDED_DIRS / EXCLUDED_FILES / 隐藏目录）
  writeFileSync(join(src, '.obsidian', 'workspace.json'), '{}', 'utf8');
  writeFileSync(join(src, 'templates', '模板-会议纪要.md'), '# 模板\n', 'utf8');
  writeFileSync(join(src, '原始材料', '白皮书.pdf'), Buffer.from('%PDF-fake'));
  writeFileSync(join(src, '.gitignore'), 'node_modules\n', 'utf8');
}

let dataDir: string;
let src: string;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'kb-load-test-data-'));
  process.env.DATA_DIR = dataDir;
  src = mkdtempSync(join(tmpdir(), 'kb-load-test-src-'));
});

afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true });
  rmSync(src, { recursive: true, force: true });
  delete process.env.DATA_DIR;
});

describe('copyVault 过滤复制', () => {
  it('统计 md/asset/excluded，排除目录与 .gitignore 不落盘', async () => {
    buildSource(src);
    const result = await copyVault(src, 'demo-v');
    expect(result.mdCount).toBe(3);
    expect(result.assetCount).toBe(1);
    expect(new Set(result.excluded)).toEqual(new Set(['.obsidian', 'templates', '原始材料']));

    const dest = vaultDir('demo-v');
    expect(existsSync(join(dest, '30-技术能力', '能力-视觉质检.md'))).toBe(true);
    expect(existsSync(join(dest, '00-索引', '索引-总览.md'))).toBe(true);
    expect(existsSync(join(dest, 'assets', '示例产线图.png'))).toBe(true);
    expect(existsSync(join(dest, '.obsidian'))).toBe(false);
    expect(existsSync(join(dest, 'templates'))).toBe(false);
    expect(existsSync(join(dest, '原始材料'))).toBe(false);
    expect(existsSync(join(dest, '.gitignore'))).toBe(false);
  });

  it('目标目录已存在：拒绝整包且不改动原文件', async () => {
    buildSource(src);
    const dest = vaultDir('demo-v');
    mkdirSync(join(dest, '30-技术能力'), { recursive: true });
    writeFileSync(join(dest, '旧文档.md'), '旧内容', 'utf8');
    writeFileSync(join(dest, '30-技术能力', '能力-视觉质检.md'), '旧的质检文档内容', 'utf8');

    await expect(copyVault(src, 'demo-v')).rejects.toThrow(/vault_already_exists/i);
    expect(readFileSync(join(dest, '30-技术能力', '能力-视觉质检.md'), 'utf8')).toBe(
      '旧的质检文档内容',
    );
    expect(readdirSync(vaultRoot()).filter((n) => n.startsWith('.staging-'))).toEqual([]);
  });

  it('无 md 源目录：报错且不产生半装载状态', async () => {
    mkdirSync(join(src, 'assets'), { recursive: true });
    writeFileSync(join(src, 'assets', '只有附件.png'), Buffer.from([1, 2, 3]));
    await expect(copyVault(src, 'demo-v')).rejects.toThrow(/no markdown/i);
    expect(existsSync(vaultDir('demo-v'))).toBe(false);
    expect(readdirSync(vaultRoot()).filter((n) => n.startsWith('.staging-'))).toEqual([]);
  });

  it('源目录不存在：报错', async () => {
    await expect(copyVault(join(src, '不存在'), 'demo-v')).rejects.toThrow(
      /source directory not found/i,
    );
  });
});

describe('scanVault 扫描解析', () => {
  beforeEach(async () => {
    buildSource(src);
    await copyVault(src, 'demo-v');
  });

  it('frontmatter 剥离与 title 提取（H1 / 文件名回退）', async () => {
    const { docs } = await scanVault('demo-v');
    const byPath = new Map(docs.map((d) => [d.path, d]));

    const 质检 = byPath.get('30-技术能力/能力-视觉质检.md')!;
    expect(质检.frontmatter).toContain('tags:');
    expect(质检.frontmatter).toContain('机器视觉质检'); // aliases 参与索引口径
    expect(质检.frontmatter).not.toContain('---'); // 分隔行不进入 frontmatter 块
    expect(质检.content.startsWith('\n# 能力-视觉质检')).toBe(true);
    expect(质检.content).not.toContain('maturity'); // frontmatter 不混入正文
    expect(质检.title).toBe('能力-视觉质检');

    const 无H1 = byPath.get('00-索引/索引-总览.md')!;
    expect(无H1.title).toBe('索引-总览'); // 无 H1 → 文件名去扩展名
    expect(无H1.frontmatter).toContain('索引');
    expect(无H1.content).toContain('多模态');
  });

  it('sha256/bytes 与手工 createHash 一致（整文件含 frontmatter）', async () => {
    const { docs } = await scanVault('demo-v');
    expect(docs).toHaveLength(3);
    for (const doc of docs) {
      const buf = readFileSync(join(vaultDir('demo-v'), ...doc.path.split('/')));
      expect(doc.sha256).toBe(createHash('sha256').update(buf).digest('hex'));
      expect(doc.bytes).toBe(buf.length);
    }
  });

  it('tree 仅含 md 与含 md 目录，排除目录与附件不出现', async () => {
    const { assets, tree } = await scanVault('demo-v');
    expect(assets).toHaveLength(1);
    expect(assets[0]!.path).toBe('assets/示例产线图.png');
    expect(assets[0]!.bytes).toBe(8);

    const names: string[] = [];
    const walk = (nodes: KbTreeNode[]): void => {
      for (const n of nodes) {
        names.push(n.name);
        if (n.children) walk(n.children);
      }
    };
    walk(tree);

    expect(names).not.toContain('.obsidian');
    expect(names).not.toContain('templates');
    expect(names).not.toContain('原始材料');
    expect(names).not.toContain('assets'); // 纯附件目录不进树
    expect(names).not.toContain('示例产线图.png'); // 附件文件不进树
    // 顶层：目录在前、同级名称 zh 排序
    expect(tree.map((n) => n.name)).toEqual(['00-索引', '30-技术能力']);
    const 技术 = tree.find((n) => n.name === '30-技术能力')!;
    expect(技术.children!.map((c) => c.name)).toEqual(['能力-边缘部署.md', '能力-视觉质检.md']);
    expect(技术.children!.every((c) => c.type === 'md' && typeof c.title === 'string')).toBe(true);
  });
});
