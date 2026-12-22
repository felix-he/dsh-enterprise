/**
 * @file 治理态势推导单测
 * @desc 覆盖发布阻断与 server planPublishAction 同口径（未封装 / 适配锚落后 / 锚为空放行 / 封装中不算阻断）、
 *   适配锚来源与撤回后回落、待办排序、待发布队列、官方纳入状态、最近变更排序
 * @author TraeCode
 */
import { describe, expect, it } from 'vitest';

import type { Extension, Preset } from '../../src/contracts/catalog';
import type {
  DesktopPackage,
  DesktopPackageList,
  OfficialLatest,
} from '../../src/contracts/desktop';
import type { Artifact } from '../../src/contracts/artifacts';
import {
  anchorAfterWithdraw,
  derivePendingQueue,
  deriveRecentChanges,
  deriveReleaseBlockers,
  deriveTodos,
  latestRegistered,
  officialInclusion,
} from '../../src/lib/governance';

function pkg(over: Partial<DesktopPackage>): DesktopPackage {
  return {
    id: over.version ?? 'id',
    version: '3.8.0',
    platform: 'win-x64',
    source: 'official-auto',
    status: 'published',
    isCurrent: false,
    exePath: '',
    exeSha512: '',
    exeSize: 0,
    ymlData: {},
    revision: 1,
    enterprisePath: 'desktop-packages/win-x64/x/enterprise.exe',
    enterpriseSha512: null,
    enterpriseSize: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    packaging: null,
    ...over,
  };
}

function list(packages: DesktopPackage[], anchor: string | null): DesktopPackageList {
  return { packages, latestArtifactDesktopVersion: anchor, serverUrl: null };
}

describe('deriveReleaseBlockers', () => {
  it('待发布版本高于适配锚 → 适配锚落后', () => {
    const result = deriveReleaseBlockers(
      list([pkg({ version: '3.9.0', status: 'pending' })], '3.8.0'),
    );
    expect(result).toMatchObject([{ version: '3.9.0', reason: 'behind', anchor: '3.8.0' }]);
  });

  it('等于适配锚放行；锚为空放行（与 server 一致）', () => {
    expect(
      deriveReleaseBlockers(list([pkg({ version: '3.8.0', status: 'pending' })], '3.8.0')),
    ).toEqual([]);
    expect(
      deriveReleaseBlockers(list([pkg({ version: '3.9.0', status: 'pending' })], null)),
    ).toEqual([]);
  });

  it('未封装优先于适配锚判定，并带出最近封装失败原因', () => {
    const result = deriveReleaseBlockers(
      list(
        [
          pkg({
            version: '3.9.0',
            status: 'pending',
            enterprisePath: null,
            packaging: { inFlight: false, lastError: 'nsis 失败', lastFinishedAt: null },
          }),
        ],
        '3.8.0',
      ),
    );
    expect(result).toMatchObject([{ reason: 'unpackaged', lastError: 'nsis 失败' }]);
  });

  it('封装进行中不算阻断；非 pending 不参与', () => {
    const result = deriveReleaseBlockers(
      list(
        [
          pkg({
            version: '3.9.0',
            status: 'pending',
            enterprisePath: null,
            packaging: { inFlight: true, lastError: null, lastFinishedAt: null },
          }),
          pkg({ version: '4.0.0', status: 'downloading' }),
          pkg({ version: '3.7.0-rc.1', status: 'published' }),
        ],
        '3.8.0',
      ),
    );
    expect(result).toEqual([]);
  });

  it('prerelease 语义：3.8.0-rc.1 低于 3.8.0 放行', () => {
    expect(
      deriveReleaseBlockers(list([pkg({ version: '3.8.0-rc.1', status: 'pending' })], '3.8.0')),
    ).toEqual([]);
  });
});

function artifact(over: Partial<Artifact>): Artifact {
  return {
    artifactId: 'enterprise-pack',
    version: '1.0.0',
    manifestSha256: 'a'.repeat(64),
    status: 'registered',
    createdAt: '2026-01-01T00:00:00.000Z',
    desktopVersion: '1.0.0',
    ...over,
  };
}

describe('适配锚', () => {
  const older = artifact({ version: '1.0.0', desktopVersion: '1.0.0' });
  const withdrawn = artifact({
    version: '1.2.0',
    desktopVersion: '1.2.0',
    status: 'withdrawn',
    createdAt: '2026-03-01T00:00:00.000Z',
  });
  const latest = artifact({
    version: '1.1.0',
    desktopVersion: '1.1.0',
    createdAt: '2026-02-01T00:00:00.000Z',
  });
  const all = [withdrawn, latest, older];

  it('锚来源取最新登记且未撤回的装配包', () => {
    expect(latestRegistered(all)).toBe(latest);
    expect(latestRegistered([withdrawn])).toBeUndefined();
  });

  it('撤回锚来源时回落到上一已登记版本，否则锚不变', () => {
    expect(anchorAfterWithdraw(all, latest)).toEqual({ from: '1.1.0', to: '1.0.0' });
    expect(anchorAfterWithdraw(all, older)).toBeNull();
    expect(anchorAfterWithdraw([latest], latest)).toEqual({ from: '1.1.0', to: null });
  });
});

const official = (version: string): OfficialLatest => ({
  official: { version, sha512: '', size: 0, releaseDate: '', fileName: '' },
  current: null,
  comparison: 'can-include',
  checkedAt: '',
});

describe('deriveTodos 与 officialInclusion', () => {
  it('阻断在前，其后是下载中与未纳入的官方新版', () => {
    const l = list(
      [
        pkg({ version: '3.8.0', isCurrent: true }),
        pkg({ version: '3.9.0', status: 'pending' }),
        pkg({ version: '3.9.1', status: 'downloading' }),
      ],
      '3.8.0',
    );
    const todos = deriveTodos(l, official('4.0.0'));
    expect(todos.map((t) => t.tone)).toEqual(['danger', 'warn', 'warn']);
    expect(todos[2]?.title).toBe('官方新版 4.0.0 尚未纳入');
  });

  it('官方版本已登记时按登记状态判定', () => {
    const l = list(
      [
        pkg({ version: '3.8.0', isCurrent: true }),
        pkg({ version: '3.9.0', status: 'downloading' }),
      ],
      null,
    );
    expect(officialInclusion(official('3.8.0'), l)).toBe('current');
    expect(officialInclusion(official('3.9.0'), l)).toBe('downloading');
    expect(officialInclusion(official('4.0.0'), l)).toBe('not-included');
  });
});

const presets: Preset[] = [
  {
    presetId: 'contract-review',
    displayName: '合同审查',
    status: 'published',
    versions: [
      {
        version: '1.0.0',
        status: 'published',
        sha256: '',
        createdAt: '2026-01-01T00:00:00Z',
        submittedBy: '张三',
      },
      {
        version: '1.1.0',
        status: 'draft',
        sha256: '',
        createdAt: '2026-01-03T00:00:00Z',
        submittedBy: null,
      },
    ],
  },
];

const extensions: Extension[] = [
  {
    id: 'e1',
    type: 'plugin',
    name: 'kb-tools',
    displayName: '知识库工具',
    description: '',
    createdAt: '',
    updatedAt: '',
    versions: [
      {
        version: '0.2.0',
        status: 'draft',
        sha256: '',
        size: 0,
        createdAt: '2026-01-02T00:00:00Z',
        origin: 'original',
        upstreamRepo: null,
        upstreamVersion: null,
        license: null,
        siblingPackages: null,
        submittedBy: { id: 'u1', displayName: '李四' },
      },
    ],
  },
];

describe('derivePendingQueue', () => {
  it('只收 draft，按提交时间倒序，提交者取展示名', () => {
    const queue = derivePendingQueue(presets, extensions);
    expect(queue.map((q) => `${q.kind}:${q.id}@${q.version}:${q.submittedBy}`)).toEqual([
      'preset:contract-review@1.1.0:null',
      'plugin:kb-tools@0.2.0:李四',
    ]);
  });

  it('专家遗留草稿不进队列，插件 draft 仍进队列', () => {
    const stalePreset: Preset = {
      presetId: 'trade-assistant',
      displayName: '贸易通助手',
      status: 'published',
      versions: [
        {
          version: '1.2.0',
          status: 'draft',
          sha256: '',
          createdAt: '2026-11-21T17:45:50.594Z',
          submittedBy: null,
        },
        {
          version: '1.3.0',
          status: 'published',
          sha256: '',
          createdAt: '2026-11-21T18:18:39.272Z',
          submittedBy: null,
        },
      ],
    };
    const queue = derivePendingQueue([stalePreset], extensions);
    expect(queue.map((q) => `${q.kind}:${q.id}@${q.version}`)).toEqual(['plugin:kb-tools@0.2.0']);
  });
});

describe('deriveRecentChanges', () => {
  it('多源合并按时间倒序并截断', () => {
    const changes = deriveRecentChanges(
      {
        presets,
        extensions,
        artifacts: [
          {
            artifactId: 'dsh-desktop-enterprise',
            version: '1.0.0',
            manifestSha256: '',
            status: 'withdrawn',
            createdAt: '2026-01-04T00:00:00Z',
            desktopVersion: '3.8.0',
          },
        ],
        desktop: list(
          [pkg({ version: '3.8.0', isCurrent: true, updatedAt: '2025-12-31T00:00:00Z' })],
          null,
        ),
      },
      3,
    );
    expect(changes.map((c) => `${c.subject}:${c.action}`)).toEqual([
      '装配包:登记 1.0.0（已撤回）',
      '专家:提交 1.1.0',
      '插件:提交 0.2.0',
    ]);
    expect(changes[0]?.tone).toBe('danger');
  });
});
