// 拉起前清理回环 dsh-auth- cookie：只删失效会话，不动其它主机与其它名字；
// launchDesktop 在 spawn 之前完成清理，清理失败不阻断启动。
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HOME_DIR } from '../src/config.js';
import {
  clearStaleDesktopAuthCookies,
  desktopAuthCookieDatabasePath,
  DESKTOP_AUTH_COOKIE_PREFIX,
} from '../src/desktop-auth-cookies.js';
import { launchDesktop } from '../src/start.js';

const require = createRequire(import.meta.url);
const spawn = vi.hoisted(() => vi.fn(() => ({ unref: vi.fn() })));
vi.mock('node:child_process', () => ({ spawn }));

interface CookieRow {
  host_key: string;
  name: string;
}

let dir: string | undefined;
const originalAppData = process.env.APPDATA;

afterEach(() => {
  process.env.APPDATA = originalAppData;
  spawn.mockReset();
  spawn.mockImplementation(() => ({ unref: vi.fn() }));
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

function tempDir(): string {
  dir = mkdtempSync(join(tmpdir(), 'dsh-auth-cookie-'));
  return dir;
}

function openDb(path: string) {
  const { DatabaseSync } = require('node:sqlite') as {
    DatabaseSync: new (location: string) => {
      exec(sql: string): void;
      prepare(sql: string): {
        run(...params: string[]): unknown;
        all(): CookieRow[];
      };
      close(): void;
    };
  };
  return new DatabaseSync(path);
}

function seed(path: string, rows: CookieRow[]): void {
  const db = openDb(path);
  db.exec('CREATE TABLE cookies (host_key TEXT NOT NULL, name TEXT NOT NULL, value TEXT NOT NULL)');
  const insert = db.prepare('INSERT INTO cookies (host_key, name, value) VALUES (?, ?, ?)');
  for (const row of rows) insert.run(row.host_key, row.name, 'secret');
  db.close();
}

function readRows(path: string): CookieRow[] {
  const db = openDb(path);
  const rows = db.prepare('SELECT host_key, name FROM cookies ORDER BY host_key, name').all();
  db.close();
  return rows;
}

describe('desktopAuthCookieDatabasePath', () => {
  it('用 APPDATA 定位官方桌面的 Network/Cookies', () => {
    expect(desktopAuthCookieDatabasePath({ APPDATA: 'C:\\Users\\me\\AppData\\Roaming' })).toBe(
      join('C:\\Users\\me\\AppData\\Roaming', '@deepseek-ai', 'dsh-desktop', 'Network', 'Cookies'),
    );
  });

  it('没有 APPDATA 时不猜测路径', () => {
    expect(desktopAuthCookieDatabasePath({})).toBeUndefined();
    expect(desktopAuthCookieDatabasePath({ APPDATA: '' })).toBeUndefined();
  });
});

describe('clearStaleDesktopAuthCookies', () => {
  it('只删除回环主机上的 dsh-auth- cookie，其余行原样', () => {
    const path = join(tempDir(), 'Cookies');
    seed(path, [
      { host_key: '127.0.0.1', name: `${DESKTOP_AUTH_COOKIE_PREFIX}old-port` },
      { host_key: 'localhost', name: `${DESKTOP_AUTH_COOKIE_PREFIX}other` },
      { host_key: '[::1]', name: `${DESKTOP_AUTH_COOKIE_PREFIX}v6` },
      { host_key: '127.0.0.1', name: 'dsh-auth' },
      { host_key: '127.0.0.1', name: `x${DESKTOP_AUTH_COOKIE_PREFIX}no` },
      { host_key: 'platform.deepseek.com', name: `${DESKTOP_AUTH_COOKIE_PREFIX}keep` },
      { host_key: '127.0.0.1', name: 'session' },
    ]);

    expect(clearStaleDesktopAuthCookies(path)).toBe(3);
    expect(readRows(path)).toEqual([
      { host_key: '127.0.0.1', name: 'dsh-auth' },
      { host_key: '127.0.0.1', name: 'session' },
      { host_key: '127.0.0.1', name: `x${DESKTOP_AUTH_COOKIE_PREFIX}no` },
      { host_key: 'platform.deepseek.com', name: `${DESKTOP_AUTH_COOKIE_PREFIX}keep` },
    ]);
    expect(clearStaleDesktopAuthCookies(path)).toBe(0);
  });

  it('不是 cookie 库时抛错', () => {
    const path = join(tempDir(), 'Cookies');
    writeFileSync(path, 'not a database');
    expect(() => clearStaleDesktopAuthCookies(path)).toThrow();
  });
});

describe('launchDesktop', () => {
  const cfg = {
    serverUrl: 'http://127.0.0.1:3000',
    desktopExePath: 'D:\\DeepSeek Harness\\DeepSeek Harness.exe',
    desktopRuntimeJson: 'D:\\DeepSeek Harness\\runtime.json',
  };

  it('spawn 之前清掉失效 cookie，并把 DSH_HOME 交给桌面', () => {
    const root = tempDir();
    const cookiePath = join(root, '@deepseek-ai', 'dsh-desktop', 'Network', 'Cookies');
    mkdirSync(join(cookiePath, '..'), { recursive: true });
    seed(cookiePath, [
      { host_key: '127.0.0.1', name: `${DESKTOP_AUTH_COOKIE_PREFIX}stale` },
      { host_key: '127.0.0.1', name: 'session' },
    ]);
    process.env.APPDATA = root;
    let remainingAtSpawn = -1;
    spawn.mockImplementation(() => {
      remainingAtSpawn = readRows(cookiePath).length;
      return { unref: vi.fn() };
    });

    launchDesktop(cfg);

    expect(remainingAtSpawn).toBe(1);
    expect(readRows(cookiePath)).toEqual([{ host_key: '127.0.0.1', name: 'session' }]);
    expect(spawn).toHaveBeenCalledWith(cfg.desktopExePath, [], {
      env: expect.objectContaining({ DSH_HOME: HOME_DIR, APPDATA: root }),
      detached: true,
      stdio: 'ignore',
    });
  });

  it('cookie 库打不开时仍拉起桌面', () => {
    const root = tempDir();
    const cookiePath = join(root, '@deepseek-ai', 'dsh-desktop', 'Network', 'Cookies');
    mkdirSync(join(cookiePath, '..'), { recursive: true });
    writeFileSync(cookiePath, 'not a database');
    process.env.APPDATA = root;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    launchDesktop(cfg);

    expect(warn).toHaveBeenCalledWith(expect.stringContaining('不阻断启动'));
    expect(spawn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});
