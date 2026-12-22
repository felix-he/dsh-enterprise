// KB 路由 fail closed 语义单测（vi.mock 隔离 DB，不依赖真实 PG）：
// 审计写失败 → 503 audit_unavailable 且响应不含文档内容；审计成功 → 200；授权集外 vault → 403 + denied 审计
// mock 覆盖面：service.js（app.ts 启动装载 + routes/admin-routes 实际用到的全部导出）、
// credentials.js（resolveKct/mintKct 可控）、audit.js（recordAudit 可切换 resolve/reject）
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

// DATA_DIR 指向临时目录：vaults/test-v/a.md 为真实落盘文件（文档读取走真实 fs）
const dataDir = mkdtempSync(join(tmpdir(), 'kb-fc-'));
process.env.DATA_DIR = dataDir;

const DOC_BODY = '示例科技产线知识库文档内容：视觉质检双引擎方案与来料分选流程。';
const DOC_FILE = `---\ntags:\n  - 示例\n---\n\n# 文档 A\n\n${DOC_BODY}`;

let app: FastifyInstance;

beforeAll(async () => {
  mkdirSync(join(dataDir, 'vaults', 'test-v'), { recursive: true });
  writeFileSync(join(dataDir, 'vaults', 'test-v', 'a.md'), DOC_FILE, 'utf8');
  app = await buildApp();
});

afterAll(async () => {
  await app.close();
  rmSync(dataDir, { recursive: true, force: true });
  delete process.env.DATA_DIR;
});

beforeEach(() => {
  const kct = {
    kctId: 'k1',
    accountId: 'a1',
    vaults: [{ vaultId: 'test-v', displayName: '示例知识库', canWrite: false }],
  };
  vi.mocked(resolveKct).mockReset();
  vi.mocked(resolveKct).mockResolvedValue(kct);
  vi.mocked(recordAudit).mockReset();
  vi.mocked(recordAudit).mockResolvedValue(undefined);
});

describe('GET /api/kb/vaults/:vaultId/docs/* fail closed', () => {
  it('审计写失败 → 503 audit_unavailable 且响应体不含文档内容', async () => {
    vi.mocked(recordAudit).mockRejectedValueOnce(new Error('audit db down'));
    const res = await app.inject({
      method: 'GET',
      url: '/api/kb/vaults/test-v/docs/a.md',
      headers: { authorization: 'Bearer any-kct' },
    });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: 'audit_unavailable' });
    expect(res.body).not.toContain('视觉质检'); // 内容绝不随失败响应下发
  });

  it('审计成功 → 200 且 body 含 content/sha256，read 审计先于下发', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/kb/vaults/test-v/docs/a.md',
      headers: { authorization: 'Bearer any-kct' },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      content: string;
      sha256: string;
      bytes: number;
      frontmatter: string | null;
    };
    expect(body.content).toContain('视觉质检');
    expect(body.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(body.bytes).toBeGreaterThan(0);
    expect(vi.mocked(recordAudit)).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'read',
        vaultId: 'test-v',
        targetPath: 'a.md',
        accountId: 'a1',
        kctId: 'k1',
      }),
    );
  });

  it('快照外 vault → 403 vault_not_authorized + denied 审计且无内容', async () => {
    vi.mocked(resolveKct).mockResolvedValue({
      kctId: 'k1',
      accountId: 'a1',
      vaults: [{ vaultId: 'other-v', displayName: '别的库', canWrite: false }],
    });
    const res = await app.inject({
      method: 'GET',
      url: '/api/kb/vaults/test-v/docs/a.md',
      headers: { authorization: 'Bearer any-kct' },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'vault_not_authorized' });
    expect(res.body).not.toContain('视觉质检');
    expect(vi.mocked(recordAudit)).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'denied', vaultId: 'test-v', targetPath: 'a.md' }),
    );
  });

  it('KCT 校验不通过（resolveKct 返回 null）→ 401', async () => {
    vi.mocked(resolveKct).mockResolvedValue(null);
    const res = await app.inject({
      method: 'GET',
      url: '/api/kb/vaults/test-v/docs/a.md',
      headers: { authorization: 'Bearer bad-kct' },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: 'unauthorized' });
  });

  it('非 .md 路径 → 400 not_a_document（路径合法先放行）', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/kb/vaults/test-v/docs/a.png',
      headers: { authorization: 'Bearer any-kct' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'not_a_document' });
  });

  it('路径穿越（编码变体）→ 400 invalid_path', async () => {
    for (const rel of ['..%2F..%2F.env', '..%5C..%5Cx']) {
      const res = await app.inject({
        method: 'GET',
        url: `/api/kb/vaults/test-v/docs/${rel}`,
        headers: { authorization: 'Bearer any-kct' },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: 'invalid_path' });
    }
  });
});
