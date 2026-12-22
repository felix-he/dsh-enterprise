// 路由级测试（发布/feed 路由/permalink 与启动器版本清单端点）：发布/回退 current 指针换指、feed 登记驱动
// 契约、permalink 双形态与 404/穿越、启动器自举更新清单端点与封装 sidecar 生命周期。
// vi.mock 隔离 DB（不依赖真实 PG）：drizzle 查询链以 eq 条件解码落到内存行（发布/回退 = 两条 update
// 按 where 过滤应用，指针语义可断言）；DATA_DIR 指向临时目录，exe/zip/sidecar/build-manifest 走真实
// 文件系统。真实 SQL/流式语义另由真机集成自检覆盖（SERVER_PORT=3993）。
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setGenerateArtifactOptionsForTests } from '../../src/artifacts/generate-artifact.js';

// 假库内存态（vi.hoisted：mock 工厂与用例共享）
const state = vi.hoisted(() => ({
  packages: [] as Array<Record<string, unknown>>,
  artifacts: [] as Array<Record<string, unknown>>,
  session: null as Record<string, unknown> | null, // resolveSession 返回的 admin 账号行
}));

vi.mock('../../src/db/index.js', async () => {
  const { desktopPackages, artifacts, sessions } = await import('../../src/db/schema.js');

  // DB 列名 → TS 属性名映射（drizzle 条件里 Column.name 为 DB 名如 is_current；内存行为 TS 键如 isCurrent）
  const columnMap = new Map<string, string>();
  for (const table of [desktopPackages, artifacts, sessions]) {
    for (const [tsKey, col] of Object.entries(table as unknown as Record<string, unknown>)) {
      if (
        col != null &&
        typeof col === 'object' &&
        typeof (col as { name?: unknown }).name === 'string'
      ) {
        columnMap.set((col as { name: string }).name, tsKey);
      }
    }
  }

  // drizzle 条件解码：and/eq 的 SQL 对象 → [TS 属性名, 绑定值] 对。真实 Column 的绑定值经
  // Param 包装（{ value: <原始值> }）；StringChunk 的 value 为数组（跳过）。isNull/gt 等不产生
  // 对 → 不参与行过滤（与被测路径语义兼容）
  const decodeEq = (cond: unknown): Array<[string, unknown]> => {
    const pairs: Array<[string, unknown]> = [];
    const walk = (node: unknown): void => {
      if (node == null || typeof node !== 'object') return;
      const chunks = (node as { queryChunks?: unknown[] }).queryChunks;
      if (!Array.isArray(chunks)) return;
      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        if (chunk == null || typeof chunk !== 'object') continue;
        if (
          typeof (chunk as { name?: unknown }).name === 'string' &&
          !('value' in chunk) &&
          !('queryChunks' in chunk)
        ) {
          // 列 chunk：向后找绑定值 chunk（原始值或 Param 包装）
          for (let j = i + 1; j < chunks.length; j++) {
            const v = chunks[j];
            let bound: unknown;
            let hit = false;
            if (v == null || typeof v !== 'object') {
              bound = v;
              hit = true;
            } else {
              const val = (v as { value?: unknown }).value;
              if (val !== undefined && !Array.isArray(val) && typeof val !== 'object') {
                bound = val; // Param 包装的原始绑定值
                hit = true;
              }
            }
            if (hit) {
              const name = (chunk as { name: string }).name;
              pairs.push([columnMap.get(name) ?? name, bound]);
              break;
            }
          }
        } else if (Array.isArray((chunk as { queryChunks?: unknown[] }).queryChunks)) {
          walk(chunk); // 嵌套 and(...)
        }
      }
    };
    walk(cond);
    return pairs;
  };
  const matches = (row: Record<string, unknown>, pairs: Array<[string, unknown]>): boolean =>
    pairs.every(([k, v]) => row[k] === v);
  const tableKind = (t: unknown): 'packages' | 'artifacts' | 'sessions' | 'other' =>
    t === desktopPackages
      ? 'packages'
      : t === artifacts
        ? 'artifacts'
        : t === sessions
          ? 'sessions'
          : 'other';

  // select 链（thenable：await 即取行；投影不裁剪——路由只读取所选键，整行返回等价）
  const makeSelect = () => {
    const chain = {
      table: null as unknown,
      wherePairs: [] as Array<[string, unknown]>,
      ordered: false,
      limitN: undefined as number | undefined,
      from(t: unknown) {
        chain.table = t;
        return chain;
      },
      innerJoin() {
        return chain;
      },
      where(c: unknown) {
        chain.wherePairs.push(...decodeEq(c));
        return chain;
      },
      orderBy() {
        chain.ordered = true;
        return chain;
      },
      limit(n?: number) {
        if (typeof n === 'number') chain.limitN = n;
        return chain;
      },
      then(onFulfilled: (rows: unknown[]) => void, onRejected?: (e: unknown) => void) {
        try {
          const kind = tableKind(chain.table);
          let rows =
            kind === 'packages'
              ? state.packages.filter((r) => matches(r, chain.wherePairs))
              : kind === 'artifacts'
                ? state.artifacts.filter((r) => matches(r, chain.wherePairs))
                : kind === 'sessions'
                  ? state.session
                    ? [state.session]
                    : []
                  : [];
          if (chain.ordered) {
            rows = [...rows].sort((a, b) => {
              const ta = a.createdAt instanceof Date ? a.createdAt.getTime() : 0;
              const tb = b.createdAt instanceof Date ? b.createdAt.getTime() : 0;
              return tb - ta;
            });
          }
          if (chain.limitN !== undefined) rows = rows.slice(0, chain.limitN);
          onFulfilled(rows);
        } catch (e) {
          onRejected?.(e);
        }
      },
    };
    return chain;
  };
  // update 链：按解码 where 过滤应用 set（发布/回退指针换指的可观察语义）
  const makeUpdate = () => {
    const chain = {
      table: null as unknown,
      values: {} as Record<string, unknown>,
      wherePairs: [] as Array<[string, unknown]>,
      set(v: Record<string, unknown>) {
        chain.values = v;
        return chain;
      },
      where(c: unknown) {
        chain.wherePairs.push(...decodeEq(c));
        return chain;
      },
      then(onFulfilled: (rows: unknown[]) => void, onRejected?: (e: unknown) => void) {
        try {
          const kind = tableKind(chain.table);
          const rows =
            kind === 'packages' ? state.packages : kind === 'artifacts' ? state.artifacts : [];
          for (const row of rows)
            if (matches(row, chain.wherePairs)) Object.assign(row, chain.values);
          onFulfilled([]);
        } catch (e) {
          onRejected?.(e);
        }
      },
    };
    return chain;
  };
  // delete 链：按解码 where 过滤移除行（手动清理的可观察语义）
  const makeDelete = () => {
    const chain = {
      table: null as unknown,
      wherePairs: [] as Array<[string, unknown]>,
      where(c: unknown) {
        chain.wherePairs.push(...decodeEq(c));
        return chain;
      },
      then(onFulfilled: (rows: unknown[]) => void, onRejected?: (e: unknown) => void) {
        try {
          const kind = tableKind(chain.table);
          const rows =
            kind === 'packages' ? state.packages : kind === 'artifacts' ? state.artifacts : [];
          for (let i = rows.length - 1; i >= 0; i--) {
            const row = rows[i];
            if (row && matches(row, chain.wherePairs)) rows.splice(i, 1);
          }
          onFulfilled([]);
        } catch (e) {
          onRejected?.(e);
        }
      },
    };
    return chain;
  };
  const db = {
    select: () => makeSelect(),
    selectDistinctOn: () => makeSelect(),
    update: (t: unknown) => {
      const chain = makeUpdate();
      chain.table = t;
      return chain;
    },
    delete: (t: unknown) => {
      const chain = makeDelete();
      chain.table = t;
      return chain;
    },
    // insert 链（一键登记适配装配包用例真实插行）：values 后落内存行；
    // artifacts 行补 DB 列默认值（status/createdAt）——registered 过滤与 latest 指针语义保真
    insert: (t: unknown) => {
      const kind = tableKind(t);
      const rows =
        kind === 'packages' ? state.packages : kind === 'artifacts' ? state.artifacts : [];
      return {
        values(v: Record<string, unknown>) {
          rows.push(
            kind === 'artifacts' ? { status: 'registered', createdAt: new Date(), ...v } : v,
          );
          return Promise.resolve([]);
        },
      };
    },
    transaction: async (cb: (tx: unknown) => Promise<unknown>) => cb(db),
    execute: async () => [],
  };
  return { db };
});

import { buildApp } from '../../src/app.js';
import { buildArtifact, packTar, type TrimProfile } from '@dsh-enterprise/shared';
import { buildManualYmlData } from '../../src/desktop-packages/routes.js';
import {
  enterpriseZipFileName,
  enterpriseZipRelPath,
  findLauncherManifestEntry,
  launcherSidecarRelPath,
  packageEnterpriseDesktop,
} from '../../src/desktop-packages/package.js';
import type { FastifyInstance } from 'fastify';

// build.js mock：启动器 sidecar 生命周期用例绕开真实 SEA 构建——仅需确定字节的假 exe 产物。
// DATA_DIR 在模块体赋值，工厂返回的函数体在用例调用时才读 env，时序安全
vi.mock('../../src/desktop-packages/build.js', () => ({
  buildEnterpriseExes: async () => {
    const { mkdirSync, writeFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const dir = join(process.env.DATA_DIR!, 'desktop-packages', '.build');
    mkdirSync(join(dir, 'launcher'), { recursive: true });
    const setupExe = join(dir, 'setup-enterprise.exe');
    const launcherExe = join(dir, 'launcher', 'launcher.exe');
    writeFileSync(setupExe, Buffer.from('fake-sea-setup-enterprise-exe-content'));
    writeFileSync(launcherExe, Buffer.from('fake-sea-launcher-exe-content'));
    return { setupExe, launcherExe, cacheHit: true };
  },
}));

const dataDir = mkdtempSync(join(tmpdir(), 'dsh-desktop-routes-'));
process.env.DATA_DIR = dataDir;
const ADMIN = { authorization: 'Bearer test-token' };

interface AddPackageOpts {
  version: string;
  status?: 'pending' | 'published' | 'downloading' | 'failed';
  isCurrent?: boolean;
  packaged?: boolean;
}

// 登记行 + 落盘 fixture：exe（feed 通道）、企业包 zip（permalink 通道）与启动器 sidecar +
// enterpriseManifest（启动器自举更新通道）均写入临时 DATA_DIR
function addPackage(opts: AddPackageOpts): {
  exeBytes: Buffer;
  zipBytes: Buffer | null;
  sidecarBytes: Buffer | null;
  sha512: string;
} {
  const exeBytes = Buffer.from(`fake-official-exe-${opts.version}-content`);
  const sha512 = createHash('sha512').update(exeBytes).digest('base64');
  const fileName = `deepseek-harness-${opts.version}-win-x64.exe`;
  const exeRel = join('desktop-packages', 'win-x64', opts.version, fileName);
  const exeAbs = join(dataDir, exeRel);
  mkdirSync(dirname(exeAbs), { recursive: true });
  writeFileSync(exeAbs, exeBytes);

  let zipBytes: Buffer | null = null;
  let sidecarBytes: Buffer | null = null;
  let enterprisePath: string | null = null;
  let enterpriseManifest: { files: { name: string; sha512: string; size: number }[] } | null = null;
  if (opts.packaged) {
    zipBytes = Buffer.from(`fake-enterprise-zip-${opts.version}-content`);
    const zipRel = enterpriseZipRelPath('win-x64', opts.version, 1);
    writeFileSync(join(dataDir, zipRel), zipBytes);
    enterprisePath = zipRel;
    // sidecar（launcher-r1.exe）与 manifest launcher 条目字节对齐（封装产物同源语义）
    sidecarBytes = Buffer.from(`fake-launcher-exe-${opts.version}-content`);
    writeFileSync(join(dataDir, launcherSidecarRelPath('win-x64', opts.version, 1)), sidecarBytes);
    enterpriseManifest = {
      files: [
        { name: 'setup.exe', sha512: 'setup-sha', size: 11 },
        {
          name: `payload/official/${fileName}`,
          sha512: 'official-sha',
          size: 12,
        },
        {
          name: 'payload/launcher.exe',
          sha512: createHash('sha512').update(sidecarBytes).digest('base64'),
          size: sidecarBytes.length,
        },
        { name: 'payload/bootstrap.json', sha512: 'bootstrap-sha', size: 13 },
      ],
    };
  }
  state.packages.push({
    id: randomUUID(),
    version: opts.version,
    platform: 'win-x64',
    source: 'manual-upload',
    status: opts.status ?? 'pending',
    exePath: exeRel,
    exeSha512: sha512,
    exeSize: exeBytes.length,
    ymlData: buildManualYmlData({
      version: opts.version,
      fileName,
      sha512,
      size: exeBytes.length,
      releaseDate: '2026-10-30T00:00:00.000Z',
      publisherName: null,
    }),
    isCurrent: opts.isCurrent ?? false,
    revision: opts.packaged ? 1 : null,
    enterprisePath,
    enterpriseManifest,
    enterpriseSha512: opts.packaged ? 'zip-sha' : null,
    enterpriseSize: zipBytes?.length ?? null,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  return { exeBytes, zipBytes, sidecarBytes, sha512 };
}

// 最新 registered 发行物 fixture：artifacts 行 + 真实 build-manifest.json（latestArtifactDesktopVersion 走真实 fs）
function setLatestArtifact(desktopVersion: string | null): void {
  state.artifacts.length = 0;
  if (desktopVersion === null) return;
  state.artifacts.push({
    artifactId: 'ent-test',
    version: '1.0.0',
    manifestSha256: 'e'.repeat(64),
    bundlePath: 'artifacts/ent-test/1.0.0.tar',
    status: 'registered',
    createdAt: new Date(),
  });
  const manifestDir = join(dataDir, 'artifacts', 'ent-test', '1.0.0');
  mkdirSync(manifestDir, { recursive: true });
  writeFileSync(
    join(manifestDir, 'build-manifest.json'),
    JSON.stringify({ desktopVersion }),
    'utf8',
  );
}

const rowOf = (version: string): Record<string, unknown> | undefined =>
  state.packages.find((r) => r.version === version);

let app: FastifyInstance;
beforeAll(async () => {
  app = await buildApp();
});
beforeEach(() => {
  state.packages.length = 0;
  state.artifacts.length = 0;
  state.session = { id: 'u1', username: 'admin', displayName: null, role: 'admin' };
});

describe('POST /api/admin/desktop-packages/:version/publish（发布决策）', () => {
  it('未认证 401 / 非管理员 403', async () => {
    state.session = null;
    expect(
      (await app.inject({ method: 'POST', url: '/api/admin/desktop-packages/1.0.0/publish' }))
        .statusCode,
    ).toBe(401);
    state.session = { id: 'u2', username: 'user', displayName: null, role: 'user' };
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/desktop-packages/1.0.0/publish',
      headers: ADMIN,
    });
    expect(res.statusCode).toBe(403);
  });

  it('未登记 → 404', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/desktop-packages/9.9.9/publish',
      headers: ADMIN,
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toBe('该版本未登记');
  });

  it('已登记未封装 → 409（permalink 指向企业包产物）', async () => {
    setLatestArtifact('0.2.1-rc.3');
    addPackage({ version: '0.2.1-rc.3', packaged: false });
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/desktop-packages/0.2.1-rc.3/publish',
      headers: ADMIN,
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toContain('尚未封装企业包');
    expect(res.json().reason).toBe('unpackaged');
    expect(rowOf('0.2.1-rc.3')!.isCurrent).toBe(false); // 指针未动
  });

  it('behind 拦截：包版本超出最新发行物 desktopVersion → 409 + 中文指引', async () => {
    setLatestArtifact('0.2.1-rc.3');
    addPackage({ version: '9.9.9', packaged: true });
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/desktop-packages/9.9.9/publish',
      headers: ADMIN,
    });
    expect(res.statusCode).toBe(409);
    const error = res.json().error as string;
    expect(error).toContain('版本适配拦截');
    expect(error).toContain('9.9.9');
    expect(error).toContain('0.2.1-rc.3');
    expect(error).toContain('先登记');
    expect(res.json().reason).toBe('behind');
    expect(res.json().artifactDesktopVersion).toBe('0.2.1-rc.3');
    expect(rowOf('9.9.9')!.isCurrent).toBe(false);
  });

  it('发布成功：current 指针换指（旧 current 置 false、新行 true + published）+ permalink 响应', async () => {
    setLatestArtifact('0.2.1-rc.3');
    addPackage({ version: '0.2.0-rc.9', status: 'published', isCurrent: true, packaged: true });
    addPackage({ version: '0.2.1-rc.3', packaged: true });
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/desktop-packages/0.2.1-rc.3/publish',
      headers: ADMIN,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      version: '0.2.1-rc.3',
      status: 'published',
      isCurrent: true,
      permalink: {
        current: '/downloads/desktop/current',
        version: '/downloads/desktop/0.2.1-rc.3',
      },
    });
    expect(rowOf('0.2.0-rc.9')!.isCurrent).toBe(false); // 旧 current 行换指
    expect(rowOf('0.2.0-rc.9')!.status).toBe('published'); // 旧行状态不动
    expect(rowOf('0.2.1-rc.3')!.isCurrent).toBe(true);
    expect(rowOf('0.2.1-rc.3')!.status).toBe('published');
  });

  it('无 registered 发行物（无从判定）→ 放行（冷部署首启）', async () => {
    setLatestArtifact(null);
    addPackage({ version: '1.2.3', packaged: true });
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/desktop-packages/1.2.3/publish',
      headers: ADMIN,
    });
    expect(res.statusCode).toBe(200);
    expect(rowOf('1.2.3')!.isCurrent).toBe(true);
  });
});

describe('POST /api/admin/desktop-packages/:version/rollback（回退决策）', () => {
  it('未登记 → 404；pending → 409（仅可回退已发布版本）', async () => {
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/admin/desktop-packages/8.8.8/rollback',
          headers: ADMIN,
        })
      ).statusCode,
    ).toBe(404);
    addPackage({ version: '0.2.1-rc.2', status: 'pending', packaged: true });
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/desktop-packages/0.2.1-rc.2/rollback',
      headers: ADMIN,
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toContain('仅可回退至已发布版本');
  });

  it('回退成功：current 指回旧 published 版本 + 响应知情提示（不可降/向前修复）', async () => {
    addPackage({ version: '0.2.0-rc.9', status: 'published', isCurrent: false, packaged: true });
    addPackage({ version: '0.2.1-rc.3', status: 'published', isCurrent: true, packaged: true });
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/desktop-packages/0.2.0-rc.9/rollback',
      headers: ADMIN,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.version).toBe('0.2.0-rc.9');
    expect(body.isCurrent).toBe(true);
    expect(body.notice).toContain('无法降级');
    expect(body.notice).toContain('向前修复');
    expect(rowOf('0.2.1-rc.3')!.isCurrent).toBe(false);
    expect(rowOf('0.2.0-rc.9')!.isCurrent).toBe(true);
  });
});

describe('GET /api/admin/desktop-packages（全版本列表）', () => {
  it('顶层增补 latestArtifactDesktopVersion 与 serverUrl（权威地址，尾斜杠归一）+ packages 行不受影响', async () => {
    setLatestArtifact('0.2.1-rc.3');
    addPackage({ version: '0.2.1-rc.3', status: 'published', isCurrent: true, packaged: true });
    process.env.ENTERPRISE_SERVER_URL = 'http://192.168.1.10:3000/'; // 烙包值前置（同封装先例；尾斜杠归一可断言）
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/admin/desktop-packages',
        headers: ADMIN,
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().latestArtifactDesktopVersion).toBe('0.2.1-rc.3');
      expect(res.json().serverUrl).toBe('http://192.168.1.10:3000'); // 恒定链接拼接源（浏览器 origin 不再依赖）
      expect(res.json().packages).toHaveLength(1);
      expect(res.json().packages[0]).toMatchObject({ version: '0.2.1-rc.3', isCurrent: true });
    } finally {
      delete process.env.ENTERPRISE_SERVER_URL;
    }
  });
});

describe('GET /api/artifacts（装配包列表）', () => {
  it('列表项增补 desktopVersion（build-manifest 直读），既有字段不受影响', async () => {
    setLatestArtifact('0.2.1-rc.3');
    const res = await app.inject({ method: 'GET', url: '/api/artifacts', headers: ADMIN });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.artifacts).toHaveLength(1);
    expect(body.artifacts[0]).toMatchObject({
      artifactId: 'ent-test',
      version: '1.0.0',
      manifestSha256: 'e'.repeat(64),
      status: 'registered',
      desktopVersion: '0.2.1-rc.3',
    });
    expect(typeof body.artifacts[0].createdAt).toBe('string');
  });
});

describe('DELETE /api/admin/desktop-packages/:version（手动清理）', () => {
  const versionDir = (version: string) => join(dataDir, 'desktop-packages', 'win-x64', version);

  it('未认证 401 / 非管理员 403', async () => {
    state.session = null;
    expect(
      (await app.inject({ method: 'DELETE', url: '/api/admin/desktop-packages/1.0.0' })).statusCode,
    ).toBe(401);
    state.session = { id: 'u2', username: 'user', displayName: null, role: 'user' };
    expect(
      (
        await app.inject({
          method: 'DELETE',
          url: '/api/admin/desktop-packages/1.0.0',
          headers: ADMIN,
        })
      ).statusCode,
    ).toBe(403);
  });

  it('未登记 → 404（重复删除 = 已清理完毕）', async () => {
    const res = await app.inject({
      method: 'DELETE',
      url: '/api/admin/desktop-packages/9.9.9',
      headers: ADMIN,
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toBe('该版本未登记');
  });

  it('current 行 → 409 + 中文指引（先回退）；DB 行与落盘文件均未动', async () => {
    addPackage({ version: '0.2.1-rc.3', status: 'published', isCurrent: true, packaged: true });
    const res = await app.inject({
      method: 'DELETE',
      url: '/api/admin/desktop-packages/0.2.1-rc.3',
      headers: ADMIN,
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toContain('不可删除');
    expect(res.json().error).toContain('回退');
    expect(rowOf('0.2.1-rc.3')).toBeDefined();
    expect(existsSync(versionDir('0.2.1-rc.3'))).toBe(true);
  });

  it('删除成功：DB 行清除 + 落盘版本目录（exe/企业包 zip）清除 + permalink 该版本 404；current 行不受影响', async () => {
    addPackage({ version: '0.2.1-rc.3', status: 'published', isCurrent: true, packaged: true });
    addPackage({ version: '0.2.0-rc.9', status: 'published', packaged: true }); // 旧 published（非 current，可删）
    expect(existsSync(versionDir('0.2.0-rc.9'))).toBe(true); // 前置：exe/zip 均落盘
    const res = await app.inject({
      method: 'DELETE',
      url: '/api/admin/desktop-packages/0.2.0-rc.9',
      headers: ADMIN,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ version: '0.2.0-rc.9', deleted: true });
    expect(rowOf('0.2.0-rc.9')).toBeUndefined();
    expect(existsSync(versionDir('0.2.0-rc.9'))).toBe(false);
    expect(
      (await app.inject({ method: 'GET', url: '/downloads/desktop/0.2.0-rc.9' })).statusCode,
    ).toBe(404);
    expect(rowOf('0.2.1-rc.3')).toBeDefined();
    expect(
      (await app.inject({ method: 'GET', url: '/downloads/desktop/current' })).statusCode,
    ).toBe(302);
    // 重复删除 → 404（幂等语义）
    expect(
      (
        await app.inject({
          method: 'DELETE',
          url: '/api/admin/desktop-packages/0.2.0-rc.9',
          headers: ADMIN,
        })
      ).statusCode,
    ).toBe(404);
  });
});

describe('GET /updates/feeds/win-x64/:file（feed 登记驱动）', () => {
  it('无 current 行 → stable.yml / nightly.yml / exe 均 404', async () => {
    expect(
      (await app.inject({ method: 'GET', url: '/updates/feeds/win-x64/stable.yml' })).statusCode,
    ).toBe(404);
    expect(
      (await app.inject({ method: 'GET', url: '/updates/feeds/win-x64/nightly.yml' })).statusCode,
    ).toBe(404);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/updates/feeds/win-x64/deepseek-harness-1.0.0-win-x64.exe',
        })
      ).statusCode,
    ).toBe(404);
  });

  it('current 行 → stable.yml 契约：200 + text/yaml + content-length=字节数 + ymlData 渲染（相对 url/sha512/size）', async () => {
    setLatestArtifact('0.2.1-rc.3');
    const { sha512, exeBytes } = addPackage({
      version: '0.2.1-rc.3',
      status: 'published',
      isCurrent: true,
      packaged: true,
    });
    const res = await app.inject({ method: 'GET', url: '/updates/feeds/win-x64/stable.yml' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/yaml');
    expect(Number(res.headers['content-length'])).toBe(Buffer.byteLength(res.body, 'utf8'));
    expect(res.body).toContain('version: 0.2.1-rc.3\n');
    expect(res.body).toContain('  - url: deepseek-harness-0.2.1-rc.3-win-x64.exe\n'); // files[].url 相对文件名
    expect(res.body).toContain(`    sha512: ${sha512}\n`);
    expect(res.body).toContain(`    size: ${exeBytes.length}\n`);
    expect(res.body).toContain('channel: stable\n');
    expect(res.body).not.toContain('http'); // 无绝对地址
  });

  it('有 current 行时 nightly.yml 仍 404（企业仅提供 stable.yml）', async () => {
    addPackage({ version: '0.2.1-rc.3', status: 'published', isCurrent: true, packaged: true });
    expect(
      (await app.inject({ method: 'GET', url: '/updates/feeds/win-x64/nightly.yml' })).statusCode,
    ).toBe(404);
  });

  it('exe 契约：200 + octet-stream + content-length + 流式内容与登记文件一致', async () => {
    const { exeBytes } = addPackage({
      version: '0.2.1-rc.3',
      status: 'published',
      isCurrent: true,
      packaged: true,
    });
    const res = await app.inject({
      method: 'GET',
      url: '/updates/feeds/win-x64/deepseek-harness-0.2.1-rc.3-win-x64.exe',
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('application/octet-stream');
    expect(Number(res.headers['content-length'])).toBe(exeBytes.length);
    expect(res.rawPayload.equals(exeBytes)).toBe(true);
  });

  it('DB 内反斜杠 exe_path 仍可按登记文件名命中 feed exe（dataBaseName 匹配）', async () => {
    const { exeBytes } = addPackage({
      version: '0.2.1-rc.3',
      status: 'published',
      isCurrent: true,
      packaged: true,
    });
    const row = rowOf('0.2.1-rc.3');
    const exePath = row!.exePath as string;
    row!.exePath = exePath.replaceAll('/', '\\');
    const res = await app.inject({
      method: 'GET',
      url: '/updates/feeds/win-x64/deepseek-harness-0.2.1-rc.3-win-x64.exe',
    });
    expect(res.statusCode).toBe(200);
    expect(res.rawPayload.equals(exeBytes)).toBe(true);
  });

  it('非 current 行登记 exe 的文件名 → 404（登记目录内其余产物不经 feed 通道）', async () => {
    addPackage({ version: '0.2.1-rc.3', status: 'published', isCurrent: true, packaged: true });
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/updates/feeds/win-x64/${enterpriseZipFileName('0.2.1-rc.3', 1)}`,
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/updates/feeds/win-x64/deepseek-harness-0.2.0-rc.9-win-x64.exe',
        })
      ).statusCode,
    ).toBe(404);
  });

  it('路径穿越拒绝（编码变体）：非 200 且 JSON 错误体（无目录外泄露）', async () => {
    for (const file of ['%2e%2e', '..%2f..%2f.env', 'nightly.yml%00']) {
      const res = await app.inject({ method: 'GET', url: `/updates/feeds/win-x64/${file}` });
      expect(res.statusCode, file).not.toBe(200);
      expect(res.headers['content-type']).toContain('application/json');
    }
  });

  it('current 切换后 yml 立即跟随（无缓存半态）', async () => {
    addPackage({ version: '0.2.0-rc.9', status: 'published', isCurrent: true, packaged: true });
    addPackage({ version: '0.2.1-rc.3', packaged: true });
    setLatestArtifact('0.2.1-rc.3');
    expect(
      (await app.inject({ method: 'GET', url: '/updates/feeds/win-x64/stable.yml' })).body,
    ).toContain('version: 0.2.0-rc.9\n');
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/admin/desktop-packages/0.2.1-rc.3/publish',
          headers: ADMIN,
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (await app.inject({ method: 'GET', url: '/updates/feeds/win-x64/stable.yml' })).body,
    ).toContain('version: 0.2.1-rc.3\n');
  });
});

describe('GET /api/admin/feed-status（三态联动登记数据）', () => {
  const feedStatus = async () =>
    (await app.inject({ method: 'GET', url: '/api/admin/feed-status', headers: ADMIN })).json();

  it('ok / ahead / behind / unknown（无 current）矩阵', async () => {
    setLatestArtifact('0.2.1-rc.3');
    expect((await feedStatus()).state).toBe('unknown'); // 无 current → available:false

    addPackage({ version: '0.2.1-rc.3', status: 'published', isCurrent: true, packaged: true });
    const ok = await feedStatus();
    expect(ok).toMatchObject({
      available: true,
      feedVersion: '0.2.1-rc.3',
      artifactDesktopVersion: '0.2.1-rc.3',
      state: 'ok',
    });

    (rowOf('0.2.1-rc.3') as { version: string }).version = '0.2.1-rc.5'; // 直接改内存行模拟 ahead
    expect((await feedStatus()).state).toBe('ahead');

    (rowOf('0.2.1-rc.5') as { version: string }).version = '0.2.1-rc.2';
    const behind = await feedStatus();
    expect(behind.state).toBe('behind');
    expect(behind.artifactDesktopVersion).toBe('0.2.1-rc.3');
  });

  it('未认证 401（admin 面）', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/admin/feed-status' })).statusCode).toBe(
      401,
    );
  });
});

describe('GET /downloads/desktop/*（匿名 permalink 双形态）', () => {
  it('恒定链接：current 在位 → 302 至按版本固定链接；无 current → 404', async () => {
    expect(
      (await app.inject({ method: 'GET', url: '/downloads/desktop/current' })).statusCode,
    ).toBe(404);
    addPackage({ version: '0.2.1-rc.3', status: 'published', isCurrent: true, packaged: true });
    const res = await app.inject({ method: 'GET', url: '/downloads/desktop/current' });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/downloads/desktop/0.2.1-rc.3');
  });

  it('DB 内反斜杠 enterprise_path 在 Linux 部署形态下仍可解析落盘文件', async () => {
    const { zipBytes } = addPackage({
      version: '0.2.1-rc.3',
      status: 'published',
      isCurrent: true,
      packaged: true,
    });
    const row = rowOf('0.2.1-rc.3');
    expect(row?.enterprisePath).toContain('/');
    const enterprisePath = row!.enterprisePath as string;
    row!.enterprisePath = enterprisePath.replaceAll('/', '\\');
    const res = await app.inject({ method: 'GET', url: '/downloads/desktop/0.2.1-rc.3' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-disposition']).toBe(
      `attachment; filename="${enterpriseZipFileName('0.2.1-rc.3', 1)}"`,
    );
    expect(res.rawPayload.equals(zipBytes!)).toBe(true);
  });

  it('按版本固定链接：200 + application/zip + attachment 文件名 + content-length + 内容一致（匿名无凭据）', async () => {
    const { zipBytes } = addPackage({
      version: '0.2.1-rc.3',
      status: 'published',
      isCurrent: true,
      packaged: true,
    });
    const res = await app.inject({ method: 'GET', url: '/downloads/desktop/0.2.1-rc.3' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('application/zip');
    expect(res.headers['content-disposition']).toBe(
      `attachment; filename="${enterpriseZipFileName('0.2.1-rc.3', 1)}"`,
    );
    expect(Number(res.headers['content-length'])).toBe(zipBytes!.length);
    expect(res.rawPayload.equals(zipBytes!)).toBe(true);
  });

  it('未发布 / 未登记 / 未封装 → 404（匿名面不泄露登记细节）', async () => {
    addPackage({ version: '0.2.1-rc.2', status: 'pending', packaged: true }); // 未发布
    addPackage({ version: '0.2.1-rc.3', status: 'published', packaged: false }); // 未封装
    expect(
      (await app.inject({ method: 'GET', url: '/downloads/desktop/0.2.1-rc.2' })).statusCode,
    ).toBe(404);
    expect(
      (await app.inject({ method: 'GET', url: '/downloads/desktop/0.2.1-rc.3' })).statusCode,
    ).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/downloads/desktop/9.8.7' })).statusCode).toBe(
      404,
    );
  });

  it('非法版本段（穿越/编码变体/非 semver）→ 非 200 且 JSON 错误体（无目录外泄露）', async () => {
    for (const version of ['%2e%2e', '..%2f..%2f.env', '1.2', 'a-b', 'x']) {
      const res = await app.inject({ method: 'GET', url: `/downloads/desktop/${version}` });
      expect(res.statusCode, version).not.toBe(200);
      expect(res.headers['content-type'], version).toContain('application/json');
    }
  });

  it('current 切换：恒定链接跟随新版，按版本链接不变（旧 published 持续可下载）', async () => {
    addPackage({ version: '0.2.0-rc.9', status: 'published', isCurrent: true, packaged: true });
    addPackage({ version: '0.2.1-rc.3', packaged: true });
    setLatestArtifact('0.2.1-rc.3');
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/admin/desktop-packages/0.2.1-rc.3/publish',
          headers: ADMIN,
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (await app.inject({ method: 'GET', url: '/downloads/desktop/current' })).headers.location,
    ).toBe('/downloads/desktop/0.2.1-rc.3');
    expect(
      (await app.inject({ method: 'GET', url: '/downloads/desktop/0.2.0-rc.9' })).statusCode,
    ).toBe(200);
  });
});

describe('GET /updates/launcher/win-x64/*（启动器自举更新清单端点契约）', () => {
  const manifestRes = () =>
    app.inject({ method: 'GET', url: '/updates/launcher/win-x64/manifest.json' });
  const exeRes = () => app.inject({ method: 'GET', url: '/updates/launcher/win-x64/launcher.exe' });

  it('无 current 行 → manifest.json / launcher.exe 均 404（匿名面 JSON 错误体）', async () => {
    for (const res of [await manifestRes(), await exeRes()]) {
      expect(res.statusCode).toBe(404);
      expect(res.json().error).toBe('文件不存在');
      expect(res.headers['content-type']).toContain('application/json');
    }
  });

  it('current 已登记未封装（revision null）→ 两端点均 404（封装不完整 = 无可自举更新内容）', async () => {
    addPackage({ version: '0.2.1-rc.3', status: 'published', isCurrent: true, packaged: false });
    expect((await manifestRes()).statusCode).toBe(404);
    expect((await exeRes()).statusCode).toBe(404);
  });

  it('清单缺启动器条目 → manifest.json 404（封装元数据不完整）', async () => {
    addPackage({ version: '0.2.1-rc.3', status: 'published', isCurrent: true, packaged: true });
    (rowOf('0.2.1-rc.3') as { enterpriseManifest: unknown }).enterpriseManifest = {
      files: [{ name: 'setup.exe', sha512: 'setup-sha', size: 11 }],
    };
    expect((await manifestRes()).statusCode).toBe(404);
  });

  it('current 已封装 → manifest.json 契约：desktopVersion/revision/launcherVersion 形态 + launcher sha512/size/url 与清单条目对齐', async () => {
    const { sidecarBytes } = addPackage({
      version: '0.2.1-rc.3',
      status: 'published',
      isCurrent: true,
      packaged: true,
    });
    const res = await manifestRes();
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('application/json');
    expect(Number(res.headers['content-length'])).toBe(Buffer.byteLength(res.body, 'utf8'));
    expect(res.json()).toEqual({
      desktopVersion: '0.2.1-rc.3',
      revision: 1,
      launcherVersion: '0.2.1-rc.3-r1', // <桌面版本>-r<修订号>
      launcher: {
        sha512: createHash('sha512').update(sidecarBytes!).digest('base64'),
        size: sidecarBytes!.length,
        url: '/updates/launcher/win-x64/launcher.exe',
      },
    });
  });

  it('launcher.exe 流式下发：200 + octet-stream + content-length + 字节与 sidecar 一致（sha512 实算比对）', async () => {
    const { sidecarBytes } = addPackage({
      version: '0.2.1-rc.3',
      status: 'published',
      isCurrent: true,
      packaged: true,
    });
    const res = await exeRes();
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('application/octet-stream');
    expect(Number(res.headers['content-length'])).toBe(sidecarBytes!.length);
    expect(res.rawPayload.equals(sidecarBytes!)).toBe(true);
    expect(createHash('sha512').update(res.rawPayload).digest('base64')).toBe(
      createHash('sha512').update(sidecarBytes!).digest('base64'),
    );
  });

  it('sidecar 文件缺失 → launcher.exe 404（行在而产物缺的防御态；清单仍来自 DB 行不受影响）', async () => {
    addPackage({ version: '0.2.1-rc.3', status: 'published', isCurrent: true, packaged: true });
    rmSync(join(dataDir, launcherSidecarRelPath('win-x64', '0.2.1-rc.3', 1)));
    expect((await exeRes()).statusCode).toBe(404);
    expect((await manifestRes()).statusCode).toBe(200);
  });

  it('current 切换后清单立即跟随（无缓存半态）', async () => {
    addPackage({ version: '0.2.0-rc.9', status: 'published', isCurrent: true, packaged: true });
    addPackage({ version: '0.2.1-rc.3', packaged: true });
    setLatestArtifact('0.2.1-rc.3');
    expect((await manifestRes()).json().desktopVersion).toBe('0.2.0-rc.9');
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/admin/desktop-packages/0.2.1-rc.3/publish',
          headers: ADMIN,
        })
      ).statusCode,
    ).toBe(200);
    expect((await manifestRes()).json().desktopVersion).toBe('0.2.1-rc.3');
  });
});

describe('packageEnterpriseDesktop sidecar 生命周期（启动器旁路落盘）', () => {
  const version = '0.2.1-rc.7';
  const sidecarPath = (revision: number) =>
    join(dataDir, launcherSidecarRelPath('win-x64', version, revision));
  const zipPath = (revision: number) =>
    join(dataDir, enterpriseZipRelPath('win-x64', version, revision));

  beforeEach(() => {
    process.env.ENTERPRISE_SERVER_URL = 'http://192.168.1.10:3000'; // 烙包值前置（封装校验）
  });
  afterEach(() => {
    delete process.env.ENTERPRISE_SERVER_URL;
  });

  it('launcherSidecarRelPath 从行字段派生（platform/version/revision → 固定布局，无请求可控段）', () => {
    expect(launcherSidecarRelPath('win-x64', '0.2.1-rc.3', 2)).toBe(
      'desktop-packages/win-x64/0.2.1-rc.3/launcher-r2.exe',
    );
  });

  it('封装 → sidecar 在位且 sha512 与 manifest launcher 条目一致；重新封装 → revision 递增 + 旧 sidecar/zip 删除', async () => {
    addPackage({ version, packaged: false }); // 登记 exe，revision null
    const fakeLauncherSha = createHash('sha512')
      .update('fake-sea-launcher-exe-content')
      .digest('base64');

    const out1 = await packageEnterpriseDesktop('win-x64', version);
    expect(out1.revision).toBe(1);
    expect(existsSync(sidecarPath(1))).toBe(true);
    expect(existsSync(zipPath(1))).toBe(true);
    const entry1 = findLauncherManifestEntry(out1.manifest);
    expect(entry1).not.toBeNull();
    expect(entry1!.sha512).toBe(fakeLauncherSha); // manifest 条目 = 假构建产物实算
    // sidecar 与 manifest launcher 条目同字节（sha512 互验，封装内建断言的行为面）
    expect(
      createHash('sha512')
        .update(readFileSync(sidecarPath(1)))
        .digest('base64'),
    ).toBe(entry1!.sha512);
    expect(rowOf(version)!.revision).toBe(1);

    // 重新封装：revision +1 → 新 sidecar/zip 在位，旧修订 sidecar/zip 均删除（产物替换）
    const out2 = await packageEnterpriseDesktop('win-x64', version);
    expect(out2.revision).toBe(2);
    expect(existsSync(sidecarPath(2))).toBe(true);
    expect(existsSync(zipPath(2))).toBe(true);
    expect(existsSync(sidecarPath(1))).toBe(false);
    expect(existsSync(zipPath(1))).toBe(false);
    const entry2 = findLauncherManifestEntry(out2.manifest);
    expect(
      createHash('sha512')
        .update(readFileSync(sidecarPath(2)))
        .digest('base64'),
    ).toBe(entry2!.sha512);
    // DB 行同步（mock update 已应用）：修订号与企业包路径指向 r2
    expect(rowOf(version)!.revision).toBe(2);
    expect(rowOf(version)!.enterprisePath).toBe(enterpriseZipRelPath('win-x64', version, 2));
  });
});

describe('POST /api/admin/desktop-packages/:version/register-adapted-artifact（一键登记适配装配包）', () => {
  // fixture 插件集（os tmpdir）：ui-brand（发行物必须携带的品牌插件）+ foo 同构第二插件
  const pluginsRoot = mkdtempSync(join(tmpdir(), 'dsh-adapt-plugins-'));
  beforeAll(() => {
    for (const name of ['ui-brand', 'foo']) {
      mkdirSync(join(pluginsRoot, name), { recursive: true });
      writeFileSync(
        join(pluginsRoot, name, 'package.json'),
        `${JSON.stringify({ name: `@local/${name}`, version: '0.0.0' }, null, 2)}\n`,
      );
    }
  });
  afterAll(() => {
    rmSync(pluginsRoot, { recursive: true, force: true });
  });
  beforeEach(() => {
    setGenerateArtifactOptionsForTests({
      artifactId: 'ent-test',
      pluginsDir: pluginsRoot,
    });
    process.env.ENTERPRISE_SERVER_URL = 'http://192.168.1.10:3000'; // 烙包值前置（同 repackage/封装先例）
  });
  afterEach(() => {
    setGenerateArtifactOptionsForTests(undefined);
    delete process.env.ENTERPRISE_SERVER_URL;
    rmSync(join(dataDir, 'artifacts'), { recursive: true, force: true });
  });

  it('主链路：behind 拦截 → 一键登记（desktopVersion 烙印 + 版本自增 + 签名落盘）→ 同版本发布通过', async () => {
    setLatestArtifact('0.2.1-rc.3'); // fixture 行 ent-test@1.0.0 → 自增基准
    addPackage({ version: '9.9.9', packaged: true });
    const blocked = await app.inject({
      method: 'POST',
      url: '/api/admin/desktop-packages/9.9.9/publish',
      headers: ADMIN,
    });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().reason).toBe('behind');

    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/desktop-packages/9.9.9/register-adapted-artifact',
      headers: ADMIN,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.artifactId).toBe('ent-test');
    expect(body.version).toBe('1.0.1'); // fixture 最新行 1.0.0 补丁位 +1
    expect(body.desktopVersion).toBe('9.9.9');
    expect(typeof body.manifestSha256).toBe('string');
    expect(body.manifestSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(body.idempotent).toBeUndefined();
    // 落盘断言：存储目录（build-manifest 烙印目标桌面版本 + 签名 manifest/sig）与下载 tar 在位
    const storeDir = join(dataDir, 'artifacts', 'ent-test', '1.0.1');
    const storedManifest = JSON.parse(
      readFileSync(join(storeDir, 'build-manifest.json'), 'utf8'),
    ) as { desktopVersion?: string };
    expect(storedManifest.desktopVersion).toBe('9.9.9');
    expect(existsSync(join(storeDir, 'manifest.json'))).toBe(true);
    expect(existsSync(join(storeDir, 'manifest.sig'))).toBe(true);
    expect(existsSync(join(dataDir, 'artifacts', 'ent-test', '1.0.1.tar'))).toBe(true);

    // mock 无 orderBy：移除旧 fixture 行使新登记行成为 latest（模拟 createdAt 序），发布应放行
    state.artifacts = state.artifacts.filter((r) => r.version !== '1.0.0');
    const published = await app.inject({
      method: 'POST',
      url: '/api/admin/desktop-packages/9.9.9/publish',
      headers: ADMIN,
    });
    expect(published.statusCode).toBe(200);
    expect(rowOf('9.9.9')!.isCurrent).toBe(true);
  });

  it('无历史登记 → 首版 0.1.0（清空 artifacts fixture）', async () => {
    setLatestArtifact(null);
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/desktop-packages/9.9.9/register-adapted-artifact',
      headers: ADMIN,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().version).toBe('0.1.0');
    expect(res.json().desktopVersion).toBe('9.9.9');
  });

  it('非法版本 → 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/desktop-packages/abc/register-adapted-artifact',
      headers: ADMIN,
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('version 必须为 semver');
  });

  it('同一插件内容与同一 desktopVersion 第二次调用幂等、不增版本', async () => {
    setLatestArtifact(null);
    const first = await app.inject({
      method: 'POST',
      url: '/api/admin/desktop-packages/9.9.9/register-adapted-artifact',
      headers: ADMIN,
    });
    expect(first.statusCode).toBe(200);
    const v1 = first.json().version as string;
    const second = await app.inject({
      method: 'POST',
      url: '/api/admin/desktop-packages/9.9.9/register-adapted-artifact',
      headers: ADMIN,
    });
    expect(second.statusCode).toBe(200);
    expect(second.json().version).toBe(v1);
    expect(second.json().idempotent).toBe(true);
    expect(state.artifacts.filter((r) => r.status === 'registered').length).toBe(1);
  });

  it('插件文件变化后登记增版本', async () => {
    setLatestArtifact(null);
    const first = await app.inject({
      method: 'POST',
      url: '/api/admin/desktop-packages/9.9.9/register-adapted-artifact',
      headers: ADMIN,
    });
    const v1 = first.json().version as string;
    writeFileSync(join(pluginsRoot, 'foo', 'touch.txt'), 'x\n');
    const second = await app.inject({
      method: 'POST',
      url: '/api/admin/desktop-packages/9.9.9/register-adapted-artifact',
      headers: ADMIN,
    });
    expect(second.json().version).not.toBe(v1);
    expect(second.json().idempotent).toBeUndefined();
    rmSync(join(pluginsRoot, 'foo', 'touch.txt'), { force: true });
  });

  it('desktopVersion 变化即使插件不变也增版本', async () => {
    setLatestArtifact(null);
    await app.inject({
      method: 'POST',
      url: '/api/admin/desktop-packages/9.9.9/register-adapted-artifact',
      headers: ADMIN,
    });
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/desktop-packages/9.9.10/register-adapted-artifact',
      headers: ADMIN,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().desktopVersion).toBe('9.9.10');
    expect(res.json().idempotent).toBeUndefined();
    expect(state.artifacts.filter((r) => r.status === 'registered').length).toBe(2);
  });

  it('已登记存储 enterprise 不可读时仍登记新版本，不返回 500', async () => {
    setLatestArtifact(null);
    const first = await app.inject({
      method: 'POST',
      url: '/api/admin/desktop-packages/9.9.9/register-adapted-artifact',
      headers: ADMIN,
    });
    expect(first.statusCode).toBe(200);
    const v1 = first.json().version as string;
    const storeDir = join(dataDir, 'artifacts', 'ent-test', v1);
    rmSync(join(storeDir, 'enterprise'), { recursive: true, force: true });
    writeFileSync(join(storeDir, 'enterprise'), 'not-a-directory');
    const second = await app.inject({
      method: 'POST',
      url: '/api/admin/desktop-packages/9.9.9/register-adapted-artifact',
      headers: ADMIN,
    });
    expect(second.statusCode).toBe(200);
    expect(second.json().version).not.toBe(v1);
    expect(second.json().idempotent).toBeUndefined();
  });

  it('客户端构建脚本非 0 退出 → 422、不登记', async () => {
    setLatestArtifact(null);
    const failPlug = join(pluginsRoot, 'build-fail');
    mkdirSync(failPlug, { recursive: true });
    mkdirSync(join(failPlug, 'scripts'), { recursive: true });
    writeFileSync(
      join(failPlug, 'package.json'),
      `${JSON.stringify({ name: '@local/build-fail', version: '0.0.0' })}\n`,
    );
    writeFileSync(join(failPlug, 'scripts', 'build.mjs'), 'process.exit(1);\n');
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/desktop-packages/9.9.9/register-adapted-artifact',
      headers: ADMIN,
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toBe('客户端构建失败：build-fail');
    expect(state.artifacts.length).toBe(0);
    rmSync(failPlug, { recursive: true, force: true });
  });
});

describe('POST /api/admin/artifacts/generate（装配包页生成）', () => {
  const pluginsRoot = mkdtempSync(join(tmpdir(), 'dsh-gen-plug-'));
  beforeAll(() => {
    for (const name of ['ui-brand', 'foo']) {
      mkdirSync(join(pluginsRoot, name), { recursive: true });
      writeFileSync(
        join(pluginsRoot, name, 'package.json'),
        `${JSON.stringify({ name: `@local/${name}`, version: '0.0.0' }, null, 2)}\n`,
      );
    }
  });
  afterAll(() => rmSync(pluginsRoot, { recursive: true, force: true }));
  beforeEach(() => {
    setGenerateArtifactOptionsForTests({
      artifactId: 'ent-test',
      pluginsDir: pluginsRoot,
    });
    process.env.ENTERPRISE_SERVER_URL = 'http://192.168.1.10:3000';
  });
  afterEach(() => {
    setGenerateArtifactOptionsForTests(undefined);
    delete process.env.ENTERPRISE_SERVER_URL;
    rmSync(join(dataDir, 'artifacts'), { recursive: true, force: true });
  });

  it('无已封装桌面 → 409', async () => {
    addPackage({ version: '1.0.0', status: 'pending', packaged: false });
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/artifacts/generate',
      headers: ADMIN,
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe('尚无已封装的桌面安装包，请先完成桌面封装');
  });

  it('有 current 下发时锚等于 current', async () => {
    addPackage({ version: '2.0.0', status: 'published', isCurrent: true, packaged: true });
    addPackage({ version: '3.0.0', status: 'pending', packaged: true });
    const preview = await app.inject({
      method: 'GET',
      url: '/api/admin/artifacts/generate-preview',
      headers: ADMIN,
    });
    expect(preview.json().desktopVersion).toBe('2.0.0');
    expect(preview.json().anchorSource).toBe('current');
    const gen = await app.inject({
      method: 'POST',
      url: '/api/admin/artifacts/generate',
      headers: ADMIN,
    });
    expect(gen.statusCode).toBe(200);
    expect(gen.json().desktopVersion).toBe('2.0.0');
  });

  it('无 current 时锚为最高已封装版本', async () => {
    addPackage({ version: '1.0.0', status: 'published', packaged: true });
    addPackage({ version: '2.5.0', status: 'pending', packaged: true });
    const preview = await app.inject({
      method: 'GET',
      url: '/api/admin/artifacts/generate-preview',
      headers: ADMIN,
    });
    expect(preview.json().desktopVersion).toBe('2.5.0');
    expect(preview.json().anchorSource).toBe('highest-packaged');
  });
});

describe('管理员上传装配包与撤回回落', () => {
  const trim: TrimProfile = { version: 1, patches: [] };

  async function makeTar(version: string, desktopVersion?: string): Promise<Buffer> {
    const dir = mkdtempSync(join(tmpdir(), 'admin-art-'));
    const tarPath = `${dir}.tar`;
    try {
      buildArtifact(dir, trim, {
        artifactId: 'ent-distro',
        version,
        ...(desktopVersion !== undefined ? { desktopVersion } : {}),
      });
      await packTar(dir, tarPath);
      return readFileSync(tarPath);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(tarPath, { force: true });
    }
  }

  function postTar(url: string, file: Buffer, headers: Record<string, string> = ADMIN) {
    const boundary = '----artifactboundary';
    const payload = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="bundle"; filename="ent.tar"\r\nContent-Type: application/x-tar\r\n\r\n`,
      ),
      file,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    return app.inject({
      method: 'POST',
      url,
      headers: { ...headers, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload,
    });
  }

  beforeEach(() => {
    addPackage({ version: '9.9.9', status: 'published', isCurrent: true });
  });

  afterEach(() => {
    rmSync(join(dataDir, 'artifacts'), { recursive: true, force: true });
  });

  it('未登录 401，非管理员 403', async () => {
    const file = await makeTar('0.3.0', '9.9.9');
    state.session = null;
    expect((await postTar('/api/admin/artifacts', file, {})).statusCode).toBe(401);
    state.session = { id: 'u2', username: 'user', displayName: null, role: 'user' };
    expect((await postTar('/api/admin/artifacts', file)).statusCode).toBe(403);
    expect(state.artifacts).toHaveLength(0);
  });

  it('锚不一致或没有当前已发布桌面时拒绝，不新增版本', async () => {
    const mismatch = await postTar('/api/admin/artifacts', await makeTar('0.3.0', '1.2.3'));
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.json().error).toContain('不一致');
    expect(state.artifacts).toHaveLength(0);

    state.packages.length = 0;
    const missing = await postTar('/api/admin/artifacts', await makeTar('0.3.0', '9.9.9'));
    expect(missing.statusCode).toBe(409);
    expect(missing.json().error).toBe('当前没有已发布桌面，不能登记');
    expect(state.artifacts).toHaveLength(0);
  });

  it('缺少清单时拒绝', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'admin-empty-'));
    const tarPath = `${dir}.tar`;
    try {
      await packTar(dir, tarPath);
      const res = await postTar('/api/admin/artifacts', readFileSync(tarPath));
      expect(res.statusCode).toBe(400);
      expect(state.artifacts).toHaveLength(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(tarPath, { force: true });
    }
  });

  it('预览不落盘；确认上传后权益清单指向该版本，散列与登记结果一致', async () => {
    const file = await makeTar('0.4.0', '9.9.9');
    const preview = await postTar('/api/admin/artifacts/preview', file);
    expect(preview.statusCode).toBe(200);
    expect(preview.json()).toMatchObject({
      artifactId: 'ent-distro',
      version: '0.4.0',
      desktopVersion: '9.9.9',
    });
    expect(state.artifacts).toHaveLength(0);

    const registered = await postTar('/api/admin/artifacts', file);
    expect(registered.statusCode).toBe(200);
    const body = registered.json();
    expect(body.manifestSha256).toMatch(/^[0-9a-f]{64}$/);
    const entitlement = await app.inject({
      method: 'GET',
      url: '/api/entitlement',
      headers: ADMIN,
    });
    expect(entitlement.statusCode).toBe(200);
    expect(entitlement.json().artifact).toMatchObject({
      artifactId: 'ent-distro',
      version: '0.4.0',
      desktopVersion: '9.9.9',
      manifestSha256: body.manifestSha256,
    });
  });

  it('撤回最新已登记版本后，权益清单返回此前那一份', async () => {
    state.artifacts.push(
      {
        id: 'old',
        artifactId: 'ent-distro',
        version: '0.1.0',
        manifestSha256: 'b'.repeat(64),
        bundlePath: 'artifacts/ent-distro/0.1.0.tar',
        status: 'registered',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
      },
      {
        id: 'new',
        artifactId: 'ent-distro',
        version: '0.2.0',
        manifestSha256: 'a'.repeat(64),
        bundlePath: 'artifacts/ent-distro/0.2.0.tar',
        status: 'registered',
        createdAt: new Date('2026-02-01T00:00:00.000Z'),
      },
    );
    for (const version of ['0.1.0', '0.2.0']) {
      const manifestDir = join(dataDir, 'artifacts', 'ent-distro', version);
      mkdirSync(manifestDir, { recursive: true });
      writeFileSync(
        join(manifestDir, 'build-manifest.json'),
        JSON.stringify({ desktopVersion: '9.9.9' }),
      );
    }

    const before = await app.inject({ method: 'GET', url: '/api/entitlement', headers: ADMIN });
    expect(before.json().artifact.version).toBe('0.2.0');

    const withdrawn = await app.inject({
      method: 'POST',
      url: '/api/artifacts/ent-distro/0.2.0/withdraw',
      headers: ADMIN,
    });
    expect(withdrawn.statusCode).toBe(200);

    const after = await app.inject({ method: 'GET', url: '/api/entitlement', headers: ADMIN });
    expect(after.statusCode).toBe(200);
    expect(after.json().artifact).toMatchObject({
      artifactId: 'ent-distro',
      version: '0.1.0',
      manifestSha256: 'b'.repeat(64),
    });
  });
});

describe('DELETE /api/admin/artifacts/:artifactId/:version（装配包手动清理）', () => {
  const artifactRoot = (artifactId: string, version: string) =>
    join(dataDir, 'artifacts', artifactId, version);
  const tarPath = (artifactId: string, version: string) =>
    join(dataDir, 'artifacts', artifactId, `${version}.tar`);

  function seedWithdrawn(artifactId: string, version: string) {
    state.artifacts.push({
      id: `art-${version}`,
      artifactId,
      version,
      manifestSha256: 'c'.repeat(64),
      bundlePath: `artifacts/${artifactId}/${version}.tar`,
      status: 'withdrawn',
      createdAt: new Date('2026-03-01T00:00:00.000Z'),
    });
    mkdirSync(artifactRoot(artifactId, version), { recursive: true });
    writeFileSync(
      join(artifactRoot(artifactId, version), 'build-manifest.json'),
      JSON.stringify({ desktopVersion: '9.9.9' }),
    );
    writeFileSync(tarPath(artifactId, version), 'tar-bytes');
  }

  it('未认证 401 / 非管理员 403', async () => {
    state.session = null;
    expect(
      (
        await app.inject({
          method: 'DELETE',
          url: '/api/admin/artifacts/ent-distro/0.3.0',
        })
      ).statusCode,
    ).toBe(401);
    state.session = { id: 'u2', username: 'user', displayName: null, role: 'user' };
    expect(
      (
        await app.inject({
          method: 'DELETE',
          url: '/api/admin/artifacts/ent-distro/0.3.0',
          headers: ADMIN,
        })
      ).statusCode,
    ).toBe(403);
  });

  it('不存在 → 404；已登记 → 409 且落盘不动', async () => {
    const missing = await app.inject({
      method: 'DELETE',
      url: '/api/admin/artifacts/ent-distro/9.9.9',
      headers: ADMIN,
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error).toBe('装配包不存在');

    state.artifacts.push({
      id: 'reg',
      artifactId: 'ent-distro',
      version: '0.5.0',
      manifestSha256: 'd'.repeat(64),
      bundlePath: 'artifacts/ent-distro/0.5.0.tar',
      status: 'registered',
      createdAt: new Date(),
    });
    mkdirSync(artifactRoot('ent-distro', '0.5.0'), { recursive: true });
    writeFileSync(tarPath('ent-distro', '0.5.0'), 'tar');

    const blocked = await app.inject({
      method: 'DELETE',
      url: '/api/admin/artifacts/ent-distro/0.5.0',
      headers: ADMIN,
    });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error).toContain('撤回');
    expect(state.artifacts.some((r) => r.version === '0.5.0')).toBe(true);
    expect(existsSync(tarPath('ent-distro', '0.5.0'))).toBe(true);
  });

  it('已撤回：DB 与落盘清除；composition 404；重复删除 404', async () => {
    seedWithdrawn('ent-distro', '0.6.0');
    const res = await app.inject({
      method: 'DELETE',
      url: '/api/admin/artifacts/ent-distro/0.6.0',
      headers: ADMIN,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      artifactId: 'ent-distro',
      version: '0.6.0',
      deleted: true,
    });
    expect(state.artifacts.some((r) => r.version === '0.6.0')).toBe(false);
    expect(existsSync(artifactRoot('ent-distro', '0.6.0'))).toBe(false);
    expect(existsSync(tarPath('ent-distro', '0.6.0'))).toBe(false);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/artifacts/ent-distro/0.6.0/composition',
          headers: ADMIN,
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await app.inject({
          method: 'DELETE',
          url: '/api/admin/artifacts/ent-distro/0.6.0',
          headers: ADMIN,
        })
      ).statusCode,
    ).toBe(404);
  });
});

afterAll(() => {
  rmSync(dataDir, { recursive: true, force: true });
});
