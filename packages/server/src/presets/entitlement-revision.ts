/**
 * @file 权益清单 revision 派生
 * @desc 取各输入时间戳的最大值
 * @author felix-he
 */

export interface EntitlementRevisionInput {
  /** 已发布专家行的 presets.updatedAt 与 preset_versions.createdAt */
  publishedRowTimestampsMs: number[];
  /** 当前账号 preset_grants.createdAt */
  grantCreatedAtMs: number[];
  /** KB 授权时间戳上界 */
  kbGrantMaxTsMs: number;
  /** 最新已登记发行物 createdAt；无发行物为 0 */
  artifactCreatedAtMs: number;
  /** 曾有 published 版本且现 status=disabled 的专家 presets.updatedAt */
  disabledPublishedPresetUpdatedAtMs: number[];
}

/** 权益清单 revision：各参与变更的时间戳最大值 */
export function maxEntitlementRevision(input: EntitlementRevisionInput): number {
  const candidates = [
    ...input.publishedRowTimestampsMs,
    ...input.grantCreatedAtMs,
    input.kbGrantMaxTsMs,
    input.artifactCreatedAtMs,
    ...input.disabledPublishedPresetUpdatedAtMs,
  ];
  return candidates.length === 0 ? 0 : Math.max(0, ...candidates);
}
