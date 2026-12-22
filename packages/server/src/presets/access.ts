/**
 * @file 已发布专家的账号授权
 * @desc 作者是该专家按时间最早的非空 submitted_by，不随后续提交转移。
 *   机器通道没有作者。enterprise-publish 不进权益清单。
 */

export const ENTERPRISE_PUBLISH_PRESET_ID = 'enterprise-publish';

export interface SubmissionAttribution {
  submittedBy: string | null;
  createdAt: Date;
}

/** 第一次由账号提交的人。全是机器通道时没有作者 */
export function authorFromSubmissions(versions: SubmissionAttribution[]): string | null {
  const ordered = [...versions].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  for (const version of ordered) {
    if (version.submittedBy) return version.submittedBy;
  }
  return null;
}

/**
 * 尚未做过作者默认授权、且已经能确定作者时，发布应补上这一次授权
 */
export function shouldApplyAuthorGrant(
  authorId: string | null,
  authorGrantApplied: boolean,
): boolean {
  return authorId != null && !authorGrantApplied;
}

/** 当前账号被授权、且不是装配包内的 enterprise-publish */
export function visiblePresetIds(
  publishedIds: string[],
  accountId: string,
  grants: { presetId: string; accountId: string }[],
): string[] {
  const allowed = new Set(
    grants.filter((grant) => grant.accountId === accountId).map((grant) => grant.presetId),
  );
  return publishedIds.filter(
    (presetId) => presetId !== ENTERPRISE_PUBLISH_PRESET_ID && allowed.has(presetId),
  );
}
