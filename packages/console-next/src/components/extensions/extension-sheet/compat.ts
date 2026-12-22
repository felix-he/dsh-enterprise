/**
 * @file 扩展兼容范围展示
 * @desc 详情属性格兼容格文案，不含 node 等治理结论字段。
 * @author TraeCode
 */
import type { ExtensionDetailVersion } from '@/contracts/catalog';

export function compatAttrText(version: ExtensionDetailVersion | undefined): string | null {
  if (version?.compatibilityCheck === undefined) return null;
  const check = version.compatibilityCheck;
  if (check.range === null) return '未声明';
  if (!check.parsed) return `${check.range} · 无法解析`;
  if (check.satisfied === null) return `${check.range} · 无锚`;
  if (check.satisfied === false) return `${check.range} · 不兼容`;
  return `${check.range} · 兼容`;
}

export function compatIncompatible(version: ExtensionDetailVersion | undefined): boolean {
  return version?.compatibilityCheck?.satisfied === false;
}
