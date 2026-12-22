// admin 只读消费：不落 kb_audit_events
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { FastifyInstance } from 'fastify';

vi.mock('../../src/kb/service.js', () => ({
  ensureIndexesLoaded: vi.fn(async () => {}),
  listVaults: vi.fn(async () => []),
  getVault: vi.fn(async () => null),
  refreshVault: vi.fn(async () => {
    throw new Error('not used');
  }),
  registerVault: vi.fn(async () => {
    throw new Error('not used');
  }),
}));

vi.mock('../../src/kb/credentials.js', () => ({
  resolveKct: vi.fn(async () => null),
  mintKct: vi.fn(async () => null),
  kctTtlHours: () => 24,
  revokeKctById: async () => 'revoked' as const,
}));

const { recordAudit } = vi.hoisted(() => ({
  recordAudit: vi.fn(async () => {}),
}));

vi.mock('../../src/kb/audit.js', () => ({
  recordAudit,
  queryAudit: vi.fn(async () => ({ rows: [], total: 0 })),
}));

vi.mock('../../src/auth/session.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/auth/session.js')>();
  return {
    ...actual,
    resolveSession: vi.fn(async (token: string) => {
      if (token === 'admin-token') {
        return {
          id: 'adm-1',
          username: 'kb-admin',
          role: 'admin' as const,
          displayName: null,
        };
      }
      return null;
    }),
  };
});

import { buildApp } from '../../src/app.js';
import { scanVault } from '../../src/kb/scanner.js';
import { kbIndexes } from '../../src/kb/search-index.js';

const dataDir = mkdtempSync(join(tmpdir(), 'kb-admin-read-'));
process.env.DATA_DIR = dataDir;

const VAULT = 'maint-v';
const ADMIN_AUTH = { authorization: 'Bearer admin-token' };

function buildFixture(): void {
  const files: [string, string][] = [
    ['索引.md', '# 索引\n\n链到 [[目标页]]。\n'],
    ['目标页.md', '# 目标页\n\n正文。\n'],
    ['其他.md', '# 其他\n\n引用 [[目标页|别名]]。\n'],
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
  recordAudit.mockClear();
});

describe('admin read routes', () => {
  it('tree + doc 成功且未写访问审计', async () => {
    const treeRes = await app.inject({
      method: 'GET',
      url: `/api/kb/admin/vaults/${VAULT}/tree`,
      headers: ADMIN_AUTH,
    });
    expect(treeRes.statusCode).toBe(200);
    const docRes = await app.inject({
      method: 'GET',
      url: `/api/kb/admin/vaults/${VAULT}/docs/${encodeURIComponent('目标页.md')}`,
      headers: ADMIN_AUTH,
    });
    expect(docRes.statusCode).toBe(200);
    const body = docRes.json() as { sha256: string; title: string };
    expect(body.title).toBe('目标页');
    expect(body.sha256).toHaveLength(64);
    expect(recordAudit).not.toHaveBeenCalled();
  });

  it('backlinks 列出入链', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/kb/admin/vaults/${VAULT}/backlinks?path=${encodeURIComponent('目标页.md')}`,
      headers: ADMIN_AUTH,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { links: { fromPath: string }[] };
    expect(body.links.length).toBeGreaterThanOrEqual(2);
    expect(recordAudit).not.toHaveBeenCalled();
  });

  it('非 admin 拒绝', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/kb/admin/vaults/${VAULT}/tree`,
      headers: { authorization: 'Bearer nope' },
    });
    expect(res.statusCode).toBe(401);
  });
});
