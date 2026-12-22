/**
 * @file 扩展详情默认分区
 * @desc 打开或换条目时按类型与当前版本 scan/status 选择初始阅读分区。
 * @author TraeCode
 */
import type { Extension, ExtensionDetailVersion } from '@/contracts/catalog';
import type { ExtensionDetailSection } from '@/components/extensions/extension-sheet/nav';

export function defaultExtensionSection(
  type: Extension['type'],
  version: ExtensionDetailVersion | undefined,
): ExtensionDetailSection {
  if (type === 'skill') return 'body';
  if (
    version?.scan === 'violations' ||
    version?.scan === 'unpack_failed' ||
    version?.status === 'draft'
  ) {
    return 'review';
  }
  return 'capability';
}

export function sectionValidForType(
  type: Extension['type'],
  section: ExtensionDetailSection,
): boolean {
  if (type === 'skill') return section === 'body' || section === 'versions';
  return section === 'review' || section === 'capability' || section === 'versions';
}
