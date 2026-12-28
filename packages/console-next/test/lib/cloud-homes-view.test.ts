/**
 * @file 云 home 状态词
 * @desc 三种进程状态与未开通展示词。
 * @author felix-he
 */
import { describe, expect, it } from 'vitest';

import type { CloudHomeInstalledPlugin } from '../../src/contracts/cloud-homes';
import type { Extension } from '../../src/contracts/catalog';
import type { DesktopPackage } from '../../src/contracts/desktop';
import { cloudHomeEntryHref } from '../../src/lib/cloud-home-entry';
import type { CloudHomeView } from '../../src/contracts/cloud-homes';
import {
  assertCloudHomeRunning,
  CLOUD_HOME_STARTING,
  CLOUD_HOME_STATUS,
  CLOUD_HOME_UNPROVISIONED,
  cloudHomeProcessStatusWord,
  filterInstalledCatalogPlugins,
  mergeAccountsWithHomes,
  needsCloudHomePoll,
  publishedDesktopVersions,
} from '../../src/lib/cloud-homes-view';
import { ApiError } from '../../src/api';

describe('cloudHomeEntryHref', () => {
  it('入口 URL 放在 hash，桥页查询串为空', () => {
    const bridge = 'http://192.168.0.36:3921/entry-bridge';
    const entry = 'http://192.168.0.36:18080/?token=fake-entry-token';
    const href = cloudHomeEntryHref(bridge, entry);
    const u = new URL(href);
    expect(u.origin + u.pathname).toBe(bridge);
    expect(u.search).toBe('');
    expect(decodeURIComponent(u.hash.slice(1))).toBe(entry);
  });
});

describe('CLOUD_HOME_STATUS', () => {
  it('进程状态中文词', () => {
    expect(CLOUD_HOME_STATUS.running.label).toBe('在跑');
    expect(CLOUD_HOME_STATUS.stopped.label).toBe('已停');
    expect(CLOUD_HOME_STATUS['start-failed'].label).toBe('拉起失败');
  });

  it('未开通不是第四种进程状态', () => {
    expect(CLOUD_HOME_UNPROVISIONED.label).toBe('未开通');
    expect('unprovisioned' in CLOUD_HOME_STATUS).toBe(false);
  });
});

function sampleHome(
  partial: Partial<CloudHomeView> & Pick<CloudHomeView, 'username'>,
): CloudHomeView {
  const now = new Date().toISOString();
  return {
    port: 18080,
    status: 'running',
    entryReady: true,
    runningVersion: '0.2.2-rc.5',
    provisionedAt: now,
    updatedAt: now,
    ...partial,
  };
}

describe('cloudHomeProcessStatusWord', () => {
  it('running 且 entryReady 不为 true 时显示启动中', () => {
    expect(cloudHomeProcessStatusWord(sampleHome({ username: 'a', entryReady: false }))).toEqual(
      CLOUD_HOME_STARTING,
    );
  });

  it('running 且 entryReady 为 true 时仍在跑', () => {
    expect(cloudHomeProcessStatusWord(sampleHome({ username: 'a', entryReady: true }))).toEqual(
      CLOUD_HOME_STATUS.running,
    );
  });
});

describe('assertCloudHomeRunning', () => {
  it('stopped 且无 startFailure 时提示进程未在跑，不冒充容器启动失败', () => {
    const now = new Date().toISOString();
    const view: CloudHomeView = {
      username: 'a',
      port: 18080,
      status: 'stopped',
      entryReady: false,
      runningVersion: null,
      provisionedAt: now,
      updatedAt: now,
      startFailure: null,
    };
    try {
      assertCloudHomeRunning(view);
      expect.fail('expected throw');
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      const api = error as ApiError;
      expect(api.message).toBe('进程未在跑');
      expect(api.status).toBe(409);
      expect(api.body).toEqual({ error: 'home_not_running' });
    }
  });
});

describe('needsCloudHomePoll', () => {
  it('存在启动中 home 时为 true', () => {
    expect(
      needsCloudHomePoll([
        sampleHome({ username: 'a', entryReady: true }),
        sampleHome({ username: 'b', entryReady: false }),
      ]),
    ).toBe(true);
  });

  it('全部就绪时为 false', () => {
    expect(needsCloudHomePoll([sampleHome({ username: 'a', entryReady: true })])).toBe(false);
  });
});

describe('mergeAccountsWithHomes', () => {
  it('停用账号仍出现在合并结果里', () => {
    const rows = mergeAccountsWithHomes(
      [
        {
          id: '1',
          username: 'off',
          displayName: null,
          role: 'user',
          disabled: true,
          createdAt: '',
        },
      ],
      [],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.username).toBe('off');
    expect(rows[0]?.disabled).toBe(true);
  });
});

describe('publishedDesktopVersions', () => {
  it('按 semver 从高到低', () => {
    const pkgs = [
      { version: '0.2.9', status: 'published' },
      { version: '0.2.10', status: 'published' },
      { version: '0.2.8', status: 'pending' },
    ] as DesktopPackage[];
    expect(publishedDesktopVersions(pkgs)).toEqual(['0.2.10', '0.2.9']);
  });
});

describe('filterInstalledCatalogPlugins', () => {
  it('依赖包不出现在表里', () => {
    const installed: CloudHomeInstalledPlugin[] = [
      { name: 'lodash', version: '4.0.0' },
      { name: 'my-plugin', version: '1.0.0' },
    ];
    const catalog = [
      { type: 'plugin', name: 'my-plugin' },
      { type: 'skill', name: 'my-skill' },
    ] as Extension[];
    expect(filterInstalledCatalogPlugins(installed, catalog)).toEqual([
      { name: 'my-plugin', version: '1.0.0' },
    ]);
  });
});
