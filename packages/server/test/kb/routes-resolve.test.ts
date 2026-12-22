// resolve 端点单测（vi.mock 隔离 DB，不依赖真实 PG；fixture 为合成脱敏中文样本，程序化生成于临时目录）：
// 三级解析（精确相对路径 / 全局唯一 basename / 最短路径 + 并列字典序）、kind 判定、原样匹配不补扩展名、
// 400 invalid_ref（缺失/空/穿越/绝对路径/反斜杠/编码变体）、404（无命中/索引未建/排除目录）、
// 403 授权集外 + denied 审计、401 无效 KCT、审计对齐 tree（list 动作 fail closed，无单值目标）
// mock 覆盖面与 kb-routes-failclosed.test.ts 一致：service.js / credentials.js / audit.js
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { FastifyInstance } from 'fastify';

vi.mock('../../src/kb/service.js', () => ({
  // buildApp 启动路径不触 DB（真实实现会查 kb_vaults）
  ensureIndexesLoaded: vi.fn(async () => {}),
  // routes.ts / admin-routes.ts 实际引用的导出全部给出假实现
  listVaults: vi.fn(async () => []),
  getVault: vi.fn(async () => null),
  refreshVault: vi.fn(async () => {
    throw new Error('not used in this test');
  }),
  registerVault: vi.fn(async () => {
    throw new Error('not used in this test');
  }),
}));

vi.mock('../../src/kb/credentials.js', () => ({
  // 默认无凭据；每个用例经 vi.mocked(resolveKct).mockResolvedValue 切换
  resolveKct: vi.fn(async () => null),
  mintKct: vi.fn(async () => null),
  kctTtlHours: () => 24,
  revokeKctById: async () => 'revoked' as const,
}));

vi.mock('../../src/kb/audit.js', () => ({
  // recordAudit 可切换 resolve / reject；queryAudit no-op
  recordAudit: vi.fn(async () => {}),
  queryAudit: vi.fn(async () => ({ rows: [], total: 0 })),
}));

import { buildApp } from '../../src/app.js';
import { recordAudit } from '../../src/kb/audit.js';
import { resolveKct } from '../../src/kb/credentials.js';
import { scanVault } from '../../src/kb/scanner.js';
import { kbIndexes } from '../../src/kb/search-index.js';

// DATA_DIR 指向临时目录：vaults/test-v 为真实落盘的合成文件（resolve 走真实 fs 枚举）
const dataDir = mkdtempSync(join(tmpdir(), 'kb-resolve-'));
process.env.DATA_DIR = dataDir;

const VAULT = 'test-v';
const AUTH = { authorization: 'Bearer any-kct' };

// 合成脱敏 fixture（虚构「示例科技」）：md + 附件——唯一名 / 同名多义（浅深层与同层并列）/
// 无扩展名 / 排除目录（原始材料）各一，覆盖三级解析全部形态
function buildFixture(): void {
  const files: [string, string | Buffer][] = [
    [
      '00-索引/索引-总览.md',
      '---\ntags:\n  - 索引\n---\n\n# 索引-总览\n\n示例科技知识库索引，含 [[能力-视觉质检]] 与 ![[示例产线图.png]]。',
    ],
    [
      '30-技术能力/能力-视觉质检.md',
      '# 能力-视觉质检\n\n示例科技产线视觉质检：双引擎方案，检出率基线 99.2%。',
    ],
    ['40-方案/说明.txt', '方案说明（浅层副本）'],
    ['40-方案/归档/说明.txt', '方案说明（深层副本）'],
    ['40-方案/v1/备注.md', '# 备注 v1\n'],
    ['40-方案/v2/备注.md', '# 备注 v2\n'],
    ['assets/示例产线图.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
    ['assets/检测报告', '无扩展名附件内容'],
    ['原始材料/机密原件.pdf', '%PDF-fake'], // EXCLUDED_DIRS：不得可解析
  ];
  for (const [rel, content] of files) {
    const abs = join(dataDir, 'vaults', VAULT, ...rel.split('/'));
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  }
}

let app: FastifyInstance;

beforeAll(async () => {
  buildFixture();
  app = await buildApp();
  // 注册态以内存索引为准（对齐 tree/search 的 vault_not_registered 判定）：真实扫描装载
  const result = await scanVault(VAULT);
  kbIndexes.rebuild(VAULT, result.docs);
  kbIndexes.setTree(VAULT, result.tree);
});

afterAll(async () => {
  await app.close();
  kbIndexes.clear();
  rmSync(dataDir, { recursive: true, force: true });
  delete process.env.DATA_DIR;
});

beforeEach(() => {
  vi.mocked(resolveKct).mockReset();
  vi.mocked(resolveKct).mockResolvedValue({
    kctId: 'k1',
    accountId: 'a1',
    vaults: [{ vaultId: VAULT, displayName: '示例知识库', canWrite: false }],
  });
  vi.mocked(recordAudit).mockReset();
  vi.mocked(recordAudit).mockResolvedValue(undefined);
});

// ref 统一 URL 编码注入（校验发生在解码后字符串上，%2e%2e 等变体同规则）
function resolveUrl(ref: string): string {
  return `/api/kb/vaults/${VAULT}/resolve?ref=${encodeURIComponent(ref)}`;
}

describe('GET /api/kb/vaults/:vaultId/resolve 三级解析', () => {
  it('一级：精确相对路径命中（doc 与 asset）', async () => {
    const doc = await app.inject({
      method: 'GET',
      url: resolveUrl('30-技术能力/能力-视觉质检.md'),
      headers: AUTH,
    });
    expect(doc.statusCode).toBe(200);
    expect(doc.json()).toEqual({ path: '30-技术能力/能力-视觉质检.md', kind: 'doc' });

    const asset = await app.inject({
      method: 'GET',
      url: resolveUrl('assets/示例产线图.png'),
      headers: AUTH,
    });
    expect(asset.statusCode).toBe(200);
    expect(asset.json()).toEqual({ path: 'assets/示例产线图.png', kind: 'asset' });
  });

  it('一级优先于 basename 多义：同名深层文件以完整路径可精确命中', async () => {
    const res = await app.inject({
      method: 'GET',
      url: resolveUrl('40-方案/归档/说明.txt'),
      headers: AUTH,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ path: '40-方案/归档/说明.txt', kind: 'asset' });
  });

  it('二级：全局唯一 basename 命中（md → doc；附件与无扩展名 ref → asset）', async () => {
    const md = await app.inject({ method: 'GET', url: resolveUrl('索引-总览.md'), headers: AUTH });
    expect(md.statusCode).toBe(200);
    expect(md.json()).toEqual({ path: '00-索引/索引-总览.md', kind: 'doc' });

    const png = await app.inject({
      method: 'GET',
      url: resolveUrl('示例产线图.png'),
      headers: AUTH,
    });
    expect(png.statusCode).toBe(200);
    expect(png.json()).toEqual({ path: 'assets/示例产线图.png', kind: 'asset' });

    const noExt = await app.inject({ method: 'GET', url: resolveUrl('检测报告'), headers: AUTH });
    expect(noExt.statusCode).toBe(200);
    expect(noExt.json()).toEqual({ path: 'assets/检测报告', kind: 'asset' });
  });

  it('原样匹配不补扩展名：无 .md 的 wikilink 形态 ref → 404（补扩展名归客户端名称索引）', async () => {
    const res = await app.inject({
      method: 'GET',
      url: resolveUrl('能力-视觉质检'),
      headers: AUTH,
    });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: 'not_found' });
  });

  it('三级：basename 多义取路径段最少者', async () => {
    const res = await app.inject({ method: 'GET', url: resolveUrl('说明.txt'), headers: AUTH });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ path: '40-方案/说明.txt', kind: 'asset' });
  });

  it('三级并列（段数相同）：字典序取最小（确定性）', async () => {
    const res = await app.inject({ method: 'GET', url: resolveUrl('备注.md'), headers: AUTH });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ path: '40-方案/v1/备注.md', kind: 'doc' });
  });

  it('排除目录（原始材料）不参与解析 → 404', async () => {
    const res = await app.inject({ method: 'GET', url: resolveUrl('机密原件.pdf'), headers: AUTH });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: 'not_found' });
  });
});

describe('GET /api/kb/vaults/:vaultId/resolve 校验与鉴权', () => {
  it.each([
    ['ref 缺失', `/api/kb/vaults/${VAULT}/resolve`],
    ['ref 空', resolveUrl('')],
    ['穿越段', resolveUrl('../机密.md')],
    ['中段穿越', resolveUrl('a/../b.md')],
    ['绝对路径', resolveUrl('/abs/机密.md')],
    ['反斜杠', resolveUrl('a\\b.md')],
    ['编码变体穿越', `/api/kb/vaults/${VAULT}/resolve?ref=${encodeURIComponent('../..')}`],
  ])('%s → 400 invalid_ref', async (_label, url) => {
    const res = await app.inject({ method: 'GET', url, headers: AUTH });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'invalid_ref' });
  });

  it('vaultId 非法 → 400 invalid_vault_id', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/kb/vaults/Bad_ID/resolve?ref=a.md',
      headers: AUTH,
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'invalid_vault_id' });
  });

  it('快照外 vault → 403 vault_not_authorized + denied 审计（targetPath 落请求 ref）', async () => {
    vi.mocked(resolveKct).mockResolvedValue({
      kctId: 'k1',
      accountId: 'a1',
      vaults: [{ vaultId: 'other-v', displayName: '别的库', canWrite: false }],
    });
    const res = await app.inject({
      method: 'GET',
      url: resolveUrl('示例产线图.png'),
      headers: AUTH,
    });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'vault_not_authorized' });
    expect(vi.mocked(recordAudit)).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'denied', vaultId: VAULT, targetPath: '示例产线图.png' }),
    );
  });

  it('KCT 校验不通过（resolveKct 返回 null）→ 401', async () => {
    vi.mocked(resolveKct).mockResolvedValue(null);
    const res = await app.inject({
      method: 'GET',
      url: resolveUrl('示例产线图.png'),
      headers: { authorization: 'Bearer bad-kct' },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: 'unauthorized' });
  });

  it('索引未建（快照内但未装载）→ 404 vault_not_registered', async () => {
    vi.mocked(resolveKct).mockResolvedValue({
      kctId: 'k1',
      accountId: 'a1',
      vaults: [
        { vaultId: VAULT, displayName: '示例知识库', canWrite: false },
        { vaultId: 'test-v2', displayName: '第二知识库', canWrite: true },
      ],
    });
    const res = await app.inject({
      method: 'GET',
      url: '/api/kb/vaults/test-v2/resolve?ref=a.md',
      headers: AUTH,
    });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: 'vault_not_registered' });
  });
});

describe('GET /api/kb/vaults/:vaultId/resolve 审计（对齐 tree：list 动作 fail closed）', () => {
  it('命中 → list 审计（与 tree 同形状：无单值目标、无检索词；session 透传）后下发', async () => {
    const res = await app.inject({
      method: 'GET',
      url: resolveUrl('示例产线图.png'),
      headers: { ...AUTH, 'x-dsh-session-id': 'sess-1' },
    });
    expect(res.statusCode).toBe(200);
    expect(vi.mocked(recordAudit)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(recordAudit)).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: 'a1',
        kctId: 'k1',
        vaultId: VAULT,
        action: 'list',
        sessionId: 'sess-1',
      }),
    );
    const call = vi.mocked(recordAudit).mock.calls[0]![0];
    expect(call.targetPath).toBeUndefined();
    expect(call.query).toBeUndefined();
  });

  it('审计写失败 → 503 audit_unavailable 且不下发解析结果', async () => {
    vi.mocked(recordAudit).mockRejectedValueOnce(new Error('audit db down'));
    const res = await app.inject({
      method: 'GET',
      url: resolveUrl('示例产线图.png'),
      headers: AUTH,
    });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: 'audit_unavailable' });
    expect(res.body).not.toContain('示例产线图'); // 解析结果绝不随失败响应下发
  });
});
