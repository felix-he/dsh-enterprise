/**
 * @file 外壳状态推导单测
 * @desc 侧栏专家角标按有待发布草稿的专家数统计（与 presetPendingPublishDraft 同口径）
 * @author TraeCode
 */
import { describe, expect, it } from 'vitest';

import type { Preset } from '../../src/contracts/catalog';
import type { GovernanceSnapshot } from '../../src/hooks/useGovernanceSnapshot';
import { deriveShellStatus } from '../../src/lib/shell-status';

function minimalSnapshot(presets: Preset[]): GovernanceSnapshot {
  return {
    presets: { ok: true, data: presets },
    extensions: { ok: true, data: [] },
    desktop: { ok: false, error: new Error('skip') },
    official: { ok: false, error: new Error('skip') },
    artifacts: { ok: false, error: new Error('skip') },
    vaults: { ok: false, error: new Error('skip') },
    telemetry: { ok: false, error: new Error('skip') },
  };
}

const staleOnly: Preset = {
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

const withPending: Preset = {
  presetId: 'demo',
  displayName: '示例',
  status: 'published',
  versions: [
    {
      version: '1.0.0',
      status: 'published',
      sha256: '',
      createdAt: '2026-01-01T00:00:00Z',
      submittedBy: null,
    },
    {
      version: '1.1.0',
      status: 'draft',
      sha256: '',
      createdAt: '2026-01-03T00:00:00Z',
      submittedBy: null,
    },
  ],
};

describe('deriveShellStatus /presets 角标', () => {
  it('只有创建时间不晚于已发布的遗留草稿时计数为 0', () => {
    const status = deriveShellStatus(minimalSnapshot([staleOnly]));
    expect(status.badges['/presets']?.count).toBe(0);
  });

  it('有待发布草稿时该专家计 1', () => {
    const status = deriveShellStatus(minimalSnapshot([withPending]));
    expect(status.badges['/presets']?.count).toBe(1);
  });
});
