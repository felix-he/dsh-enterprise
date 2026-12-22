/**
 * @file 治理快照
 * @desc 总览与外壳（顶栏状态区、侧栏角标）共用的一份数据：专家、扩展、桌面包、官方最新版、装配包、
 *   知识库、最近 200 条遥测，并行拉取、各自独立成败（某一源失败不拖垮其余）。
 *   模块级单例：首个订阅者挂载时加载，单飞（进行中的加载复用），最后一个订阅者卸载（退出登录）时
 *   中止并清空，避免换账号后残留上一会话数据。写操作成功后由调用方触发 refreshGovernanceSnapshot。
 * @author TraeCode
 */
import { useEffect, useSyncExternalStore } from 'react';

import { listArtifacts, type Artifact } from '@/contracts/artifacts';
import { listAdminExtensions, listPresets, type Extension, type Preset } from '@/contracts/catalog';
import {
  getOfficialLatest,
  listDesktopPackages,
  type DesktopPackageList,
  type OfficialLatest,
} from '@/contracts/desktop';
import { listKbVaults, type KbVault } from '@/contracts/kb';
import { listTelemetryEvents, type TelemetryEvent } from '@/contracts/telemetry';

export type Settled<T> = { ok: true; data: T } | { ok: false; error: unknown };

export interface GovernanceSnapshot {
  presets: Settled<Preset[]>;
  extensions: Settled<Extension[]>;
  desktop: Settled<DesktopPackageList>;
  /** 失败即官方源不可达（server 502） */
  official: Settled<OfficialLatest>;
  artifacts: Settled<Artifact[]>;
  vaults: Settled<KbVault[]>;
  telemetry: Settled<TelemetryEvent[]>;
}

export interface SnapshotState {
  snapshot: GovernanceSnapshot | null;
  loading: boolean;
}

let state: SnapshotState = { snapshot: null, loading: false };
let controller: AbortController | null = null;
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function emit(next: SnapshotState) {
  state = next;
  listeners.forEach((listener) => listener());
}

async function settle<T>(promise: Promise<T>): Promise<Settled<T>> {
  try {
    return { ok: true, data: await promise };
  } catch (error) {
    return { ok: false, error };
  }
}

/** 重新拉取快照；已有加载进行中时复用同一次 */
export function refreshGovernanceSnapshot(): Promise<void> {
  if (inflight) return inflight;
  controller = new AbortController();
  const { signal } = controller;
  emit({ ...state, loading: true });
  const run: Promise<void> = (async () => {
    const [presets, extensions, desktop, official, artifacts, vaults, telemetry] =
      await Promise.all([
        settle(listPresets(signal).then((r) => r.presets)),
        settle(listAdminExtensions(signal).then((r) => r.extensions)),
        settle(listDesktopPackages(signal)),
        settle(getOfficialLatest(signal)),
        settle(listArtifacts(signal).then((r) => r.artifacts)),
        settle(listKbVaults(signal).then((r) => r.vaults)),
        settle(listTelemetryEvents(signal).then((r) => r.events)),
      ]);
    if (signal.aborted) return;
    emit({
      snapshot: { presets, extensions, desktop, official, artifacts, vaults, telemetry },
      loading: false,
    });
  })().finally(() => {
    if (inflight === run) inflight = null;
  });
  inflight = run;
  return run;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      controller?.abort();
      controller = null;
      inflight = null;
      state = { snapshot: null, loading: false };
    }
  };
}

export function useGovernanceSnapshot(): SnapshotState {
  const current = useSyncExternalStore(subscribe, () => state);
  useEffect(() => {
    if (!state.snapshot && !inflight) void refreshGovernanceSnapshot();
  }, []);
  return current;
}
