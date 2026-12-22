/**
 * @file 单版本 review 合并
 * @desc 将 review 响应并入详情版本行；刷新进行中不合并上一份 scan / skillDocument。
 * @author TraeCode
 */
import type {
  Extension,
  ExtensionDetailVersion,
  ExtensionPluginReview,
  ExtensionSkillReview,
  ExtensionVersionReview,
} from '@/contracts/catalog';

export function mergeVersionReview(
  base: ExtensionDetailVersion,
  type: Extension['type'],
  review: ExtensionVersionReview | null | undefined,
  applyReview: boolean,
): ExtensionDetailVersion {
  if (!applyReview || !review) return base;
  if (type === 'plugin') {
    const plugin = review as ExtensionPluginReview;
    return {
      ...base,
      scan: plugin.scan,
      violations: plugin.violations,
      dshhub: plugin.dshhub,
      compatibilityCheck: plugin.compatibilityCheck,
    };
  }
  const skill = review as ExtensionSkillReview;
  return { ...base, skillDocument: skill.skillDocument };
}

/** 合并后是否已有本次 review 结论（失败或未合并不算） */
export function versionHasReviewPayload(
  type: Extension['type'],
  version: ExtensionDetailVersion,
): boolean {
  if (type === 'skill') return version.skillDocument !== undefined;
  return version.scan !== undefined;
}
