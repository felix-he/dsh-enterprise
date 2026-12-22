/**
 * @file 桌面安装包视图模型单测
 * @desc 覆盖两个参照系（当前下发↔锚定、待发布↔锚定）、发布闸、行内动作、轮询条件与纳入是否可发起
 * @author TraeCode
 */
import { describe, expect, it } from 'vitest';

import type {
  DesktopPackage,
  DesktopPackageList,
  OfficialLatest,
} from '../../src/contracts/desktop';
import {
  canCopyDistribution,
  canRetryInclude,
  canStartInclude,
  DESKTOP_DISTRIBUTION_CURRENT,
  distributionUrl,
  desktopDistributionVersionPath,
  driftContrast,
  driftKind,
  driftScaleText,
  needsDesktopPoll,
  officialActivityHint,
  packageSize,
  pendingCandidate,
  publishGate,
  releaseChecks,
  rollbackCandidates,
  rowActions,
  sortByUpdatedDesc,
  sourceLabel,
} from '../../src/lib/desktop-view';

function pkg(over: Partial<DesktopPackage>): DesktopPackage {
  return {
    id: over.version ?? 'id',
    version: '3.8.0',
    platform: 'win-x64',
    source: 'official-auto',
    status: 'published',
    isCurrent: false,
    exePath: 'desktop-packages/win-x64/3.8.0/app.exe',
    exeSha512: 'abc',
    exeSize: 100,
    ymlData: {},
    revision: 1,
    enterprisePath: 'desktop-packages/win-x64/3.8.0/enterprise.zip',
    enterpriseSha512: 'def',
    enterpriseSize: 200,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    packaging: null,
    ...over,
  };
}

function list(packages: DesktopPackage[], anchor: string | null): DesktopPackageList {
  return { packages, latestArtifactDesktopVersion: anchor, serverUrl: null };
}

const official = (version: string): OfficialLatest => ({
  official: { version, sha512: '', size: 0, releaseDate: '', fileName: '' },
  current: null,
  comparison: 'can-include',
  checkedAt: '2026-11-07T01:31:00.000Z',
});

describe('driftKind', () => {
  it('当前下发与锚定相同为一致，高于为桌面先发，低于为装配包先发', () => {
    expect(driftKind('3.8.4', '3.8.4')).toBe('ok');
    expect(driftKind('3.9.0', '3.8.4')).toBe('ahead');
    expect(driftKind('3.8.0', '3.8.4')).toBe('behind');
    expect(driftKind(null, '3.8.4')).toBe('unknown');
    expect(driftKind('3.8.4', null)).toBe('unknown');
  });

  it('四态文案使用当前下发与锚定，不把待发布版本写进这一句', () => {
    expect(driftScaleText('3.8.4', '3.8.4', 'ok')).toContain('3.8.4');
    expect(driftScaleText('3.8.4', '3.8.4', 'ok')).not.toContain('3.9.0');
  });

  it('待发布高于锚定时，对照句点明这是另一个参照系', () => {
    const text = driftContrast('3.9.0', '3.8.4');
    expect(text).toContain('待发布 3.9.0');
    expect(text).toContain('锚定 3.8.4');
    expect(text).toContain('适配锚落后');
    expect(text).toContain('不同版本');
  });
});

describe('publishGate 与行内动作', () => {
  it('未封装、封装中、锚落后、可发布四档', () => {
    expect(publishGate(pkg({ enterprisePath: null, packaging: null }), '3.8.0')).toBe('unpackaged');
    expect(
      publishGate(
        pkg({
          enterprisePath: null,
          packaging: { inFlight: true, lastError: null, lastFinishedAt: null },
        }),
        '3.8.0',
      ),
    ).toBe('packaging');
    expect(publishGate(pkg({ version: '3.9.0', status: 'pending' }), '3.8.0')).toBe('behind');
    expect(publishGate(pkg({ version: '3.8.0', status: 'pending' }), '3.8.0')).toBe('ready');
    expect(publishGate(pkg({ version: '3.9.0', status: 'pending' }), null)).toBe('ready');
  });

  it('适配锚检查不伪造红线结论', () => {
    const checks = releaseChecks(pkg({ version: '3.9.0', status: 'pending' }), '3.8.4');
    expect(checks.map((item) => item.key)).toEqual(['integrity', 'anchor']);
    expect(checks[1]).toMatchObject({ passed: false, tone: 'danger' });
    expect(checks[1]?.desc).toContain('适配锚落后');
  });

  it('待发布且锚落后才有发布；当前下发没有回退；失败仅官方最新版可重试', () => {
    const anchor = '3.8.0';
    expect(rowActions(pkg({ status: 'pending', version: '3.9.0' }), anchor, null)).toEqual([
      'publish',
      'repackage',
      'detail',
    ]);
    expect(
      rowActions(pkg({ status: 'pending', version: '3.9.0', enterprisePath: null }), anchor, null),
    ).toEqual(['repackage', 'detail']);
    expect(rowActions(pkg({ status: 'published', isCurrent: true }), anchor, null)).toEqual([
      'repackage',
      'detail',
    ]);
    expect(rowActions(pkg({ status: 'published', isCurrent: false }), anchor, null)).toEqual([
      'rollback',
      'repackage',
      'detail',
    ]);
    expect(rowActions(pkg({ status: 'failed', version: '3.7.6' }), anchor, '3.9.1')).toEqual([
      'detail',
    ]);
    expect(rowActions(pkg({ status: 'failed', version: '3.9.1' }), anchor, '3.9.1')).toEqual([
      'retry',
      'detail',
    ]);
    expect(rowActions(pkg({ status: 'downloading' }), anchor, '3.9.1')).toEqual(['detail']);
  });

  it('封装进行中不显示重新封装', () => {
    const actions = rowActions(
      pkg({
        status: 'pending',
        enterprisePath: null,
        packaging: { inFlight: true, lastError: null, lastFinishedAt: null },
      }),
      '3.8.0',
      null,
    );
    expect(actions).not.toContain('repackage');
  });
});

describe('轮询与纳入', () => {
  it('仅下载中或封装进行中需要轮询', () => {
    expect(needsDesktopPoll([pkg({ status: 'published' })])).toBe(false);
    expect(needsDesktopPoll([pkg({ status: 'downloading' })])).toBe(true);
    expect(
      needsDesktopPoll([
        pkg({
          status: 'pending',
          packaging: { inFlight: true, lastError: null, lastFinishedAt: null },
        }),
      ]),
    ).toBe(true);
  });

  it('已纳入不重复发起，失败可以', () => {
    expect(canStartInclude('not-included')).toBe(true);
    expect(canStartInclude('failed')).toBe(true);
    expect(canStartInclude('downloading')).toBe(false);
    expect(canStartInclude('pending')).toBe(false);
    expect(canStartInclude('current')).toBe(false);
    expect(canRetryInclude(pkg({ status: 'failed', version: '3.9.1' }), '3.9.1')).toBe(true);
    expect(canRetryInclude(pkg({ status: 'failed', version: '3.7.6' }), '3.9.1')).toBe(false);
  });

  it('回退候选不含当前下发，待发布取最高版本，列表按更新时间倒序', () => {
    const packages = [
      pkg({ version: '3.8.0', updatedAt: '2026-01-02T00:00:00.000Z' }),
      pkg({ version: '3.8.4', isCurrent: true, updatedAt: '2026-01-03T00:00:00.000Z' }),
      pkg({ version: '3.9.0', status: 'pending', updatedAt: '2026-01-04T00:00:00.000Z' }),
      pkg({ version: '3.8.2', status: 'pending', updatedAt: '2026-01-01T00:00:00.000Z' }),
    ];
    expect(rollbackCandidates(packages).map((item) => item.version)).toEqual(['3.8.0']);
    expect(pendingCandidate(packages)?.version).toBe('3.9.0');
    expect(sortByUpdatedDesc(packages).map((item) => item.version)).toEqual([
      '3.9.0',
      '3.8.4',
      '3.8.0',
      '3.8.2',
    ]);
  });
});

describe('分发链接', () => {
  it('优先 serverUrl，去掉末尾斜杠；缺省用 origin', () => {
    expect(
      distributionUrl(
        'http://192.168.1.10:3000/',
        'http://localhost:5173',
        DESKTOP_DISTRIBUTION_CURRENT,
      ),
    ).toEqual({
      url: 'http://192.168.1.10:3000/downloads/desktop/current',
      usedBrowserOrigin: false,
    });
    expect(distributionUrl(null, 'http://localhost:5173', DESKTOP_DISTRIBUTION_CURRENT)).toEqual({
      url: 'http://localhost:5173/downloads/desktop/current',
      usedBrowserOrigin: true,
    });
  });

  it('按版本路径编码；仅已发布且已封装可复制', () => {
    expect(desktopDistributionVersionPath('3.8.0')).toBe('/downloads/desktop/3.8.0');
    expect(canCopyDistribution(pkg({ status: 'published' }))).toBe(true);
    expect(canCopyDistribution(pkg({ status: 'published', enterprisePath: null }))).toBe(false);
    expect(canCopyDistribution(pkg({ status: 'pending' }))).toBe(false);
  });
});

describe('展示文案', () => {
  it('来源中文、下载中不显示大小、官方纳入一句', () => {
    expect(sourceLabel('official-auto')).toBe('官方源');
    expect(sourceLabel('manual-upload')).toBe('手动上传');
    expect(sourceLabel('official')).toBe('—');
    expect(packageSize(pkg({ status: 'downloading', exeSize: 10 }))).toBeNull();
    const hint = officialActivityHint(
      official('3.9.1'),
      false,
      list([pkg({ version: '3.9.1', status: 'downloading' })], null),
    );
    expect(hint).toBe('官方 3.9.1 已纳入，下载中');
    expect(hint).not.toMatch(/%/);
    expect(officialActivityHint(null, true, list([], null))).toBe('官方源不可达');
  });
});
