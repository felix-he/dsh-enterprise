/**
 * @file 专家能力阅读区选中项
 * @desc 技能、工具、包内插件、官方运行时插件四类列表项的唯一键与默认选中规则。
 * @author TraeCode
 */
import type { PresetVersionDetail } from '@/contracts/catalog';

export type CapabilityPick =
  | { kind: 'skill'; name: string }
  | { kind: 'tool'; name: string }
  | { kind: 'plugin-bundled'; id: string }
  | { kind: 'plugin-runtime'; id: string };

export function capabilityPickKey(pick: CapabilityPick): string {
  if (pick.kind === 'skill' || pick.kind === 'tool') return `${pick.kind}:${pick.name}`;
  return `${pick.kind}:${pick.id}`;
}

export function capabilityPickExists(detail: PresetVersionDetail, pick: CapabilityPick): boolean {
  if (pick.kind === 'skill') return detail.skills.some((s) => s.name === pick.name);
  if (pick.kind === 'tool') return detail.tools.some((t) => t.name === pick.name);
  if (pick.kind === 'plugin-bundled') {
    return detail.plugins.some((p) => p.origin === 'bundled' && p.id === pick.id);
  }
  return detail.plugins.some((p) => p.origin === 'runtime' && p.id === pick.id);
}

export function defaultCapabilityPick(detail: PresetVersionDetail): CapabilityPick | null {
  if (detail.skills.length > 0) return { kind: 'skill', name: detail.skills[0]!.name };
  if (detail.tools.length > 0) return { kind: 'tool', name: detail.tools[0]!.name };
  const bundled = detail.plugins.filter((p) => p.origin === 'bundled');
  if (bundled.length > 0) return { kind: 'plugin-bundled', id: bundled[0]!.id };
  const runtime = detail.plugins.filter((p) => p.origin === 'runtime');
  if (runtime.length > 0) return { kind: 'plugin-runtime', id: runtime[0]!.id };
  return null;
}
