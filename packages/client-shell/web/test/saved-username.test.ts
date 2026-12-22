import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getSavedLauncherUsername,
  LAUNCHER_LAST_USERNAME_KEY,
  setSavedLauncherUsername,
} from '../src/saved-username.js';

function installLocalStorageMock(): Map<string, string> {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  });
  return store;
}

describe('saved-username', () => {
  beforeEach(() => {
    installLocalStorageMock();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('无缓存时返回空串', () => {
    expect(getSavedLauncherUsername()).toBe('');
  });

  it('写入后读出 trim 结果', () => {
    setSavedLauncherUsername('  alice  ');
    expect(getSavedLauncherUsername()).toBe('alice');
    expect(localStorage.getItem(LAUNCHER_LAST_USERNAME_KEY)).toBe('alice');
  });

  it('空用户名不写缓存', () => {
    setSavedLauncherUsername('   ');
    expect(localStorage.getItem(LAUNCHER_LAST_USERNAME_KEY)).toBeNull();
  });

  it('localStorage 抛错时静默降级', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    });
    expect(getSavedLauncherUsername()).toBe('');
    expect(() => setSavedLauncherUsername('bob')).not.toThrow();
  });
});
