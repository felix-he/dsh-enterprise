// injectKct / injectApiKey / injectSubmitToken 单元测试：.credentials.yaml refs 注入三态（新建/替换/追加）+ 幂等；
// 对称删除 removeCredentialRef 三态；账号边界清键语义（登录身份切换 / 换发 403 清键、网络错误·401 保留）
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { injectKct, injectSubmitToken, removeCredentialRef } from '../src/start.js';
import { injectApiKey } from '../src/sync/command.js';

// 每用例独立临时目录（用例间文件不串扰；afterEach 清理）
let dir: string | undefined;

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

// initial 省略 = 文件不存在；否则以给定内容预置
function newFile(initial?: string): string {
  dir = mkdtempSync(join(tmpdir(), 'dsh-kct-test-'));
  const path = join(dir, '.credentials.yaml');
  if (initial !== undefined) writeFileSync(path, initial, 'utf8');
  return path;
}

describe('injectKct（refs.ENTERPRISE_KB 注入）', () => {
  it('文件不存在：创建最小结构', () => {
    const path = newFile();
    injectKct(path, 'kct-1');
    expect(readFileSync(path, 'utf8')).toBe(
      'version: 1\nrecords: {}\nrefs:\n  ENTERPRISE_KB: kct-1\n',
    );
  });

  it('已有 ENTERPRISE_KB 键：整行替换，其他行原样（DEEPSEEK_API_KEY 共存）', () => {
    const path = newFile(
      'version: 1\nrecords: {}\nrefs:\n  DEEPSEEK_API_KEY: sk-xxx\n  ENTERPRISE_KB: kct-old\n',
    );
    injectKct(path, 'kct-new');
    expect(readFileSync(path, 'utf8')).toBe(
      'version: 1\nrecords: {}\nrefs:\n  DEEPSEEK_API_KEY: sk-xxx\n  ENTERPRISE_KB: kct-new\n',
    );
  });

  it('无键、已有 refs 段（sync 先注入过 DEEPSEEK_API_KEY 的主路径）：并入段尾，不产生重复 refs 键', () => {
    const path = newFile('version: 1\nrecords: {}\nrefs:\n  DEEPSEEK_API_KEY: sk-xxx\n');
    injectKct(path, 'kct-1');
    expect(readFileSync(path, 'utf8')).toBe(
      'version: 1\nrecords: {}\nrefs:\n  DEEPSEEK_API_KEY: sk-xxx\n  ENTERPRISE_KB: kct-1\n',
    );
  });

  it('无键、无 refs 段：追加 refs 段且既有内容原样', () => {
    const path = newFile('version: 1\nrecords: {}\n');
    injectKct(path, 'kct-1');
    expect(readFileSync(path, 'utf8')).toBe(
      'version: 1\nrecords: {}\nrefs:\n  ENTERPRISE_KB: kct-1\n',
    );
  });

  it('重复注入幂等：仅一个 ENTERPRISE_KB 行，值为最新', () => {
    const path = newFile('version: 1\nrecords: {}\nrefs:\n  DEEPSEEK_API_KEY: sk-xxx\n');
    injectKct(path, 'kct-a');
    injectKct(path, 'kct-b');
    expect(readFileSync(path, 'utf8')).toBe(
      'version: 1\nrecords: {}\nrefs:\n  DEEPSEEK_API_KEY: sk-xxx\n  ENTERPRISE_KB: kct-b\n',
    );
  });
});

describe('injectSubmitToken（refs.ENTERPRISE_SUBMIT 注入）', () => {
  it('文件不存在：创建最小结构', () => {
    const path = newFile();
    injectSubmitToken(path, 'est-1');
    expect(readFileSync(path, 'utf8')).toBe(
      'version: 1\nrecords: {}\nrefs:\n  ENTERPRISE_SUBMIT: est-1\n',
    );
  });

  it('已有 ENTERPRISE_SUBMIT 键：整行替换，其他键原样', () => {
    const path = newFile(
      'version: 1\nrecords: {}\nrefs:\n  ENTERPRISE_KB: kct-1\n  ENTERPRISE_SUBMIT: est-old\n',
    );
    injectSubmitToken(path, 'est-new');
    expect(readFileSync(path, 'utf8')).toBe(
      'version: 1\nrecords: {}\nrefs:\n  ENTERPRISE_KB: kct-1\n  ENTERPRISE_SUBMIT: est-new\n',
    );
  });

  it('无键、已有 refs 段：并入段尾，不产生重复 refs 键', () => {
    const path = newFile(
      'version: 1\nrecords: {}\nrefs:\n  DEEPSEEK_API_KEY: sk-xxx\n  ENTERPRISE_KB: kct-1\n',
    );
    injectSubmitToken(path, 'est-1');
    expect(readFileSync(path, 'utf8')).toBe(
      'version: 1\nrecords: {}\nrefs:\n  DEEPSEEK_API_KEY: sk-xxx\n  ENTERPRISE_KB: kct-1\n  ENTERPRISE_SUBMIT: est-1\n',
    );
  });

  it('重复注入幂等：仅一个 ENTERPRISE_SUBMIT 行，值为最新', () => {
    const path = newFile('version: 1\nrecords: {}\nrefs:\n  ENTERPRISE_SUBMIT: est-a\n');
    injectSubmitToken(path, 'est-b');
    expect(readFileSync(path, 'utf8')).toBe(
      'version: 1\nrecords: {}\nrefs:\n  ENTERPRISE_SUBMIT: est-b\n',
    );
  });

  it('三键共存终态：start 注入两凭据 + sync 注入 api-key，refs 段唯一且互不覆盖', () => {
    const path = newFile();
    injectKct(path, 'kct-1');
    injectSubmitToken(path, 'est-1');
    injectApiKey(path, 'sk-xxx');
    expect(readFileSync(path, 'utf8')).toBe(
      'version: 1\nrecords: {}\nrefs:\n  ENTERPRISE_KB: kct-1\n  ENTERPRISE_SUBMIT: est-1\n  DEEPSEEK_API_KEY: sk-xxx\n',
    );
  });

  it('凭据换发自愈路径：start 二跑仅替换 ENTERPRISE_SUBMIT，其余键不动', () => {
    const path = newFile(
      'version: 1\nrecords: {}\nrefs:\n  DEEPSEEK_API_KEY: sk-xxx\n  ENTERPRISE_KB: kct-1\n  ENTERPRISE_SUBMIT: est-expired\n',
    );
    injectSubmitToken(path, 'est-refreshed');
    expect(readFileSync(path, 'utf8')).toBe(
      'version: 1\nrecords: {}\nrefs:\n  DEEPSEEK_API_KEY: sk-xxx\n  ENTERPRISE_KB: kct-1\n  ENTERPRISE_SUBMIT: est-refreshed\n',
    );
  });
});

describe('injectApiKey（refs.DEEPSEEK_API_KEY 注入）', () => {
  it('无键、已有 refs 段（start 先注入过 ENTERPRISE_KB 的序列）：并入段尾，不产生重复 refs 键（缺陷回归）', () => {
    const path = newFile('version: 1\nrecords: {}\nrefs:\n  ENTERPRISE_KB: kct-1\n');
    injectApiKey(path, 'sk-xxx');
    expect(readFileSync(path, 'utf8')).toBe(
      'version: 1\nrecords: {}\nrefs:\n  ENTERPRISE_KB: kct-1\n  DEEPSEEK_API_KEY: sk-xxx\n',
    );
  });

  it('已有 DEEPSEEK_API_KEY 键：整行替换，ENTERPRISE_KB 原样', () => {
    const path = newFile(
      'version: 1\nrecords: {}\nrefs:\n  DEEPSEEK_API_KEY: sk-old\n  ENTERPRISE_KB: kct-1\n',
    );
    injectApiKey(path, 'sk-new');
    expect(readFileSync(path, 'utf8')).toBe(
      'version: 1\nrecords: {}\nrefs:\n  DEEPSEEK_API_KEY: sk-new\n  ENTERPRISE_KB: kct-1\n',
    );
  });

  it('双向注入序列最终态：两种键共存且 refs 段唯一', () => {
    // 修复目标场景全链：无文件 → start 注入 KCT → sync 注入 api-key
    const path = newFile();
    injectKct(path, 'kct-1');
    injectApiKey(path, 'sk-xxx');
    expect(readFileSync(path, 'utf8')).toBe(
      'version: 1\nrecords: {}\nrefs:\n  ENTERPRISE_KB: kct-1\n  DEEPSEEK_API_KEY: sk-xxx\n',
    );
  });
});

describe('removeCredentialRef（refs 键删除，injectCredentialRef 的对称）', () => {
  it('文件不存在：无操作（不创建文件）', () => {
    const path = newFile();
    removeCredentialRef(path, 'ENTERPRISE_KB');
    expect(existsSync(path)).toBe(false);
  });

  it('refs 段无该键：无操作（内容逐字节不变，含幂等重删）', () => {
    const path = newFile('version: 1\nrecords: {}\nrefs:\n  DEEPSEEK_API_KEY: sk-xxx\n');
    removeCredentialRef(path, 'ENTERPRISE_KB');
    removeCredentialRef(path, 'ENTERPRISE_KB');
    expect(readFileSync(path, 'utf8')).toBe(
      'version: 1\nrecords: {}\nrefs:\n  DEEPSEEK_API_KEY: sk-xxx\n',
    );
  });

  it('键存在：仅删目标行，其余行原样（含缩进与顺序）', () => {
    const path = newFile(
      'version: 1\nrecords: {}\nrefs:\n  DEEPSEEK_API_KEY: sk-xxx\n  ENTERPRISE_KB: kct-admin\n  ENTERPRISE_SUBMIT: est-admin\n',
    );
    removeCredentialRef(path, 'ENTERPRISE_KB');
    expect(readFileSync(path, 'utf8')).toBe(
      'version: 1\nrecords: {}\nrefs:\n  DEEPSEEK_API_KEY: sk-xxx\n  ENTERPRISE_SUBMIT: est-admin\n',
    );
  });

  it('相继删两键后文件结构仍合法：refs 留空段头，后续注入照常并入', () => {
    const path = newFile(
      'version: 1\nrecords: {}\nrefs:\n  ENTERPRISE_KB: kct-1\n  ENTERPRISE_SUBMIT: est-1\n',
    );
    removeCredentialRef(path, 'ENTERPRISE_KB');
    removeCredentialRef(path, 'ENTERPRISE_SUBMIT');
    expect(readFileSync(path, 'utf8')).toBe('version: 1\nrecords: {}\nrefs:\n');
    injectKct(path, 'kct-new');
    expect(readFileSync(path, 'utf8')).toBe(
      'version: 1\nrecords: {}\nrefs:\n  ENTERPRISE_KB: kct-new\n',
    );
  });
});

// ── 账号边界清键（登录身份切换 + 换发语义）──
// refreshKct / refreshSubmitToken / authenticate 直连 api.js（无注入缝）——最小桩：doMock 桩替
// login / mintKct / mintSubmitCredential 三个网络函数，ApiError 等其余导出走真实现（instanceof
// 语义依赖同一 class，桩模块经 importOriginal 展开保持同源）。DSH_ENT_DIR 隔离 HOME_DIR 与
// session.json（HOME_DIR 在模块加载期固化，resetModules 后动态重载取隔离实例）。
let shellDir: string | undefined;

const CFG = { serverUrl: 'http://stub', desktopExePath: 'x', desktopRuntimeJson: 'x' };
const EXPIRES = '2099-01-01T00:00:00.000Z';
const SEED =
  'version: 1\nrecords: {}\nrefs:\n  DEEPSEEK_API_KEY: sk-xxx\n  ENTERPRISE_KB: kct-admin\n  ENTERPRISE_SUBMIT: est-admin\n';

async function loadIsolated() {
  shellDir = mkdtempSync(join(tmpdir(), 'dsh-switch-test-'));
  mkdirSync(join(shellDir, 'home'), { recursive: true });
  process.env.DSH_ENT_DIR = shellDir;
  vi.resetModules();
  vi.doMock('../src/api.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../src/api.js')>();
    return { ...actual, login: vi.fn(), mintKct: vi.fn(), mintSubmitCredential: vi.fn() };
  });
  const api = await import('../src/api.js');
  const start = await import('../src/start.js');
  const auth = await import('../src/login.js');
  return { api, start, auth };
}

afterEach(() => {
  if (shellDir) rmSync(shellDir, { recursive: true, force: true });
  shellDir = undefined;
  delete process.env.DSH_ENT_DIR;
  vi.doUnmock('../src/api.js');
  vi.resetModules();
});

function credPath(): string {
  return join(shellDir!, 'home', '.credentials.yaml');
}

// 预置 admin 换发态凭据文件（三键共存：DEEPSEEK_API_KEY 与账号无关，须始终保留）
function seedCredentials(): void {
  writeFileSync(credPath(), SEED, 'utf8');
}

function seedSession(session: Record<string, unknown>): void {
  writeFileSync(join(shellDir!, 'session.json'), JSON.stringify(session), 'utf8');
}

function readSession(): Record<string, unknown> {
  return JSON.parse(readFileSync(join(shellDir!, 'session.json'), 'utf8')) as Record<
    string,
    unknown
  >;
}

describe('登录身份切换清键（authenticate）', () => {
  it('身份切换（admin → test）：写新 session 前两键被清，DEEPSEEK_API_KEY 原样', async () => {
    const { api, auth } = await loadIsolated();
    seedSession({ token: 'est-admin', expiresAt: EXPIRES, username: 'admin' });
    seedCredentials();
    vi.mocked(api.login).mockResolvedValue({ token: 'est-test', expiresAt: EXPIRES });
    await auth.authenticate(CFG, 'test', 'pw');
    expect(readFileSync(credPath(), 'utf8')).toBe(
      'version: 1\nrecords: {}\nrefs:\n  DEEPSEEK_API_KEY: sk-xxx\n',
    );
    expect(readSession()).toEqual({ token: 'est-test', expiresAt: EXPIRES, username: 'test' });
  });

  it('同账号重登（admin → admin）：两键不动，session 换新', async () => {
    const { api, auth } = await loadIsolated();
    seedSession({ token: 'est-old', expiresAt: EXPIRES, username: 'admin' });
    seedCredentials();
    vi.mocked(api.login).mockResolvedValue({ token: 'est-new', expiresAt: EXPIRES });
    await auth.authenticate(CFG, 'admin', 'pw');
    expect(readFileSync(credPath(), 'utf8')).toBe(SEED);
    expect(readSession()).toEqual({ token: 'est-new', expiresAt: EXPIRES, username: 'admin' });
  });

  it('旧格式 session（无 username = 未知身份）：视为切换清键', async () => {
    const { api, auth } = await loadIsolated();
    seedSession({ token: 'est-legacy', expiresAt: EXPIRES });
    seedCredentials();
    vi.mocked(api.login).mockResolvedValue({ token: 'est-test', expiresAt: EXPIRES });
    await auth.authenticate(CFG, 'test', 'pw');
    expect(readFileSync(credPath(), 'utf8')).toBe(
      'version: 1\nrecords: {}\nrefs:\n  DEEPSEEK_API_KEY: sk-xxx\n',
    );
  });

  it('登录失败：不清键不写 session（清键以登录成功为前提）', async () => {
    const { api, auth } = await loadIsolated();
    seedSession({ token: 'est-admin', expiresAt: EXPIRES, username: 'admin' });
    seedCredentials();
    vi.mocked(api.login).mockRejectedValue(new Error('用户名或密码错误'));
    await expect(auth.authenticate(CFG, 'test', 'pw')).rejects.toThrow('用户名或密码错误');
    expect(readFileSync(credPath(), 'utf8')).toBe(SEED);
    expect(readSession()).toEqual({ token: 'est-admin', expiresAt: EXPIRES, username: 'admin' });
  });
});

describe('换发（refreshKct / refreshSubmitToken）', () => {
  it('refreshKct 200 且 vaults 为空：仍注入 ENTERPRISE_KB', async () => {
    const { api, start } = await loadIsolated();
    seedSession({ token: 'est-test', expiresAt: EXPIRES, username: 'test' });
    seedCredentials();
    vi.mocked(api.mintKct).mockResolvedValue({
      token: 'kct-empty',
      vaults: [],
      expiresAt: EXPIRES,
    });
    await start.refreshKct(CFG);
    expect(readFileSync(credPath(), 'utf8')).toContain('ENTERPRISE_KB: kct-empty');
  });

  it('refreshKct 网络错误 / 401：既有键保留（结果未知或同账号态，静默跳过不阻断）', async () => {
    const { api, start } = await loadIsolated();
    seedSession({ token: 'est-test', expiresAt: EXPIRES, username: 'test' });
    seedCredentials();
    vi.mocked(api.mintKct).mockRejectedValueOnce(new TypeError('fetch failed'));
    await start.refreshKct(CFG);
    vi.mocked(api.mintKct).mockRejectedValueOnce(new api.ApiError(401, '登录已过期'));
    await start.refreshKct(CFG);
    expect(readFileSync(credPath(), 'utf8')).toBe(SEED);
  });

  it('refreshSubmitToken 403：清 ENTERPRISE_SUBMIT，其余键原样', async () => {
    const { api, start } = await loadIsolated();
    seedSession({ token: 'est-test', expiresAt: EXPIRES, username: 'test' });
    seedCredentials();
    vi.mocked(api.mintSubmitCredential).mockRejectedValue(new api.ApiError(403, '未开通提交权限'));
    await start.refreshSubmitToken(CFG);
    expect(readFileSync(credPath(), 'utf8')).toBe(
      'version: 1\nrecords: {}\nrefs:\n  DEEPSEEK_API_KEY: sk-xxx\n  ENTERPRISE_KB: kct-admin\n',
    );
  });

  it('refreshSubmitToken 网络错误 / 401：既有键保留', async () => {
    const { api, start } = await loadIsolated();
    seedSession({ token: 'est-test', expiresAt: EXPIRES, username: 'test' });
    seedCredentials();
    vi.mocked(api.mintSubmitCredential).mockRejectedValueOnce(new TypeError('fetch failed'));
    await start.refreshSubmitToken(CFG);
    vi.mocked(api.mintSubmitCredential).mockRejectedValueOnce(new api.ApiError(401, '登录已过期'));
    await start.refreshSubmitToken(CFG);
    expect(readFileSync(credPath(), 'utf8')).toBe(SEED);
  });
});
