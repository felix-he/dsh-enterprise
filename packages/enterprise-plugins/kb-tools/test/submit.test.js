// kb_submit / kb_list_vaults 单测：HTTP 构造、本地校验、canWrite 透传、技能正文约束。
// 凭据与 serverUrl 走临时 DSH_HOME / DSH_ENT_DIR；fetch 全 mock，不发网络。
/* global process, Response */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let root;
let prevHome;
let prevEnt;
let fetchMock;

function writeEnv() {
  writeFileSync(
    join(root, '.credentials.yaml'),
    ['version: 1', 'refs:', '  ENTERPRISE_KB: kct-test-sample', ''].join('\n'),
    'utf8',
  );
  mkdirSync(join(root, 'ent'), { recursive: true });
  writeFileSync(
    join(root, 'ent', 'config.json'),
    JSON.stringify({ serverUrl: 'http://127.0.0.1:9' }),
    'utf8',
  );
  process.env.DSH_HOME = root;
  process.env.DSH_ENT_DIR = join(root, 'ent');
}

async function loadTools() {
  vi.resetModules();
  const mod = await import('../lib/index.js');
  const byName = new Map();
  let skillReg;
  await mod.apply({
    tools: { register: (t) => byName.set(t.name, t) },
    skills: {
      register: (s) => {
        skillReg = s;
      },
    },
  });
  return { byName, skillReg, mod };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const exec = {
  agent: { session: { id: 'sess-kb-submit-test' } },
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'kb-tools-submit-'));
  prevHome = process.env.DSH_HOME;
  prevEnt = process.env.DSH_ENT_DIR;
  writeEnv();
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(root, { recursive: true, force: true });
  if (prevHome === undefined) delete process.env.DSH_HOME;
  else process.env.DSH_HOME = prevHome;
  if (prevEnt === undefined) delete process.env.DSH_ENT_DIR;
  else process.env.DSH_ENT_DIR = prevEnt;
});

describe('kb_list_vaults canWrite', () => {
  it('透传 canWrite，缺省或非 true 为 false', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        vaults: [
          { vaultId: 'a', displayName: 'A', canWrite: true },
          { vaultId: 'b', displayName: 'B', canWrite: false },
          { vaultId: 'c', displayName: 'C' },
        ],
      }),
    );
    const { byName } = await loadTools();
    const out = await byName.get('kb_list_vaults').execute({}, exec);
    expect(out).toEqual([
      { vaultId: 'a', displayName: 'A', canWrite: true },
      { vaultId: 'b', displayName: 'B', canWrite: false },
      { vaultId: 'c', displayName: 'C', canWrite: false },
    ]);
  });
});

describe('kb_submit', () => {
  const VAULT = 'work-kb';

  it('201：POST JSON、会话头、省略空白可选字段、回执字段', async () => {
    const created = {
      id: 'sub-1',
      vaultId: VAULT,
      status: 'pending',
      suggestedTitle: null,
      suggestedPath: null,
      sha256: 'abc',
      bytes: 12,
      createdAt: '2026-11-19T00:00:00.000Z',
    };
    fetchMock.mockResolvedValue(jsonResponse(created, 201));
    const { byName } = await loadTools();
    const out = await byName.get('kb_submit').execute(
      {
        vaultId: VAULT,
        content: '# 标题\n\n正文',
        suggestedTitle: '  ',
        suggestedPath: '',
      },
      exec,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`http://127.0.0.1:9/api/kb/vaults/${VAULT}/submissions`);
    expect(init.method).toBe('POST');
    expect(init.headers.authorization).toBe('Bearer kct-test-sample');
    expect(init.headers['x-dsh-session-id']).toBe('sess-kb-submit-test');
    expect(JSON.parse(init.body)).toEqual({ content: '# 标题\n\n正文' });
    expect(out).toEqual({
      id: 'sub-1',
      vaultId: VAULT,
      status: 'pending',
      suggestedTitle: null,
      suggestedPath: null,
      sha256: 'abc',
      bytes: 12,
      createdAt: '2026-11-19T00:00:00.000Z',
    });
  });

  it('201 回执缺字段 → 格式异常，不暴露 undefined', async () => {
    fetchMock.mockResolvedValue(jsonResponse({}, 201));
    const { byName } = await loadTools();
    const out = await byName.get('kb_submit').execute({ vaultId: VAULT, content: '正文' }, exec);
    expect(out.error).toBe('kb_error');
    expect(out.message).toMatch(/格式异常/);
    expect(out.id).toBeUndefined();
  });

  it('本地校验失败不发请求', async () => {
    const { byName } = await loadTools();
    const tool = byName.get('kb_submit');
    expect((await tool.execute({ vaultId: VAULT, content: '' }, exec)).error).toBe('kb_error');
    expect((await tool.execute({ vaultId: 'BAD_ID', content: 'x' }, exec)).message).toMatch(
      /vaultId/,
    );
    expect(
      (await tool.execute({ vaultId: VAULT, content: 'x', suggestedPath: '../x' }, exec)).message,
    ).toMatch(/建议路径/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('HTTP 错误映射为中文', async () => {
    const { byName } = await loadTools();
    const tool = byName.get('kb_submit');
    const cases = [
      [403, { error: 'vault_not_authorized' }, '不可投稿'],
      [413, { error: 'submission_too_large' }, '投稿大小'],
      [400, { error: 'invalid_suggested_path' }, '建议路径'],
      [404, { error: 'vault_not_registered' }, '未注册'],
    ];
    for (const [status, body, fragment] of cases) {
      fetchMock.mockResolvedValueOnce(jsonResponse(body, status));
      const r = await tool.execute({ vaultId: VAULT, content: '正文' }, exec);
      expect(r.error).toBe('kb_error');
      expect(r.message).toContain(fragment);
    }
  });
});

describe('kb-retrieval skill', () => {
  it('含未点名时只列可投递库、等待确认、不自动投稿', async () => {
    const { skillReg } = await loadTools();
    expect(skillReg.content).toContain('未点名');
    expect(skillReg.content).toContain('kb_list_vaults');
    expect(skillReg.content).toContain('本轮不要');
    expect(skillReg.content).toContain('kb_submit');
    expect(skillReg.content).toContain('不要自动投稿');
    expect(skillReg.content).toContain('错误处理（投稿 kb_submit）');
    expect(skillReg.content).toContain('submission_too_large');
  });
});
