/**
 * @file 同步成功后落 home 根的快照（启动写回真相源）
 * @desc ADR-013：`specVersion: 2` 存 trim 声明与套件 insert，不存标记块 YAML 正文。v1 `blocks[]` 只读兼容。
 * @author felix-he
 */
import type { TrimProfile } from '../artifact/builder.js';

export const ENTERPRISE_SYNC_SNAPSHOT_FORMAT = 'dsh-enterprise-sync-snapshot' as const;

/** v1：块正文（废弃，读入后应迁移到 v2） */
export const ENTERPRISE_SYNC_SNAPSHOT_SPEC_V1 = 1 as const;
/** v2：按 id 写入所需声明 */
export const ENTERPRISE_SYNC_SNAPSHOT_SPEC_V2 = 2 as const;

export type EnterpriseSyncSnapshotSpecVersion =
  typeof ENTERPRISE_SYNC_SNAPSHOT_SPEC_V1 | typeof ENTERPRISE_SYNC_SNAPSHOT_SPEC_V2;

export interface EnterpriseSyncSnapshotArtifactPin {
  artifactId: string;
  version: string;
  desktopVersion?: string | null;
}

/** 套件插件在 patch 中的 insert 声明（子 id 即企业拥有的 loader id） */
export interface EnterpriseSuiteInsertDecl {
  pluginDir: string;
  packageVersion: string;
  insertId: string;
  packageName: string;
}

/** @deprecated v1 采集形态 */
export interface EnterpriseSyncSnapshotBlockV1 {
  id: string;
  body: string;
}

export interface EnterpriseSyncSnapshotV2 {
  format: typeof ENTERPRISE_SYNC_SNAPSHOT_FORMAT;
  specVersion: typeof ENTERPRISE_SYNC_SNAPSHOT_SPEC_V2;
  artifact?: EnterpriseSyncSnapshotArtifactPin;
  dependencies: Record<string, string>;
  bundles: string[];
  trim: TrimProfile;
  suiteInserts: EnterpriseSuiteInsertDecl[];
}

/** v1 读兼容 */
export interface EnterpriseSyncSnapshotV1 {
  format: typeof ENTERPRISE_SYNC_SNAPSHOT_FORMAT;
  specVersion: typeof ENTERPRISE_SYNC_SNAPSHOT_SPEC_V1;
  dependencies: Record<string, string>;
  bundles: string[];
  blocks: EnterpriseSyncSnapshotBlockV1[];
}

export type EnterpriseSyncSnapshot = EnterpriseSyncSnapshotV1 | EnterpriseSyncSnapshotV2;
