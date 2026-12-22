/**
 * @file 结构裁剪声明 → patch 顶格条目行
 * @author felix-he
 */
import type { TrimPatch, TrimProfile } from '../artifact/builder.js';
import { patchConfigScalar, yamlScalar } from './yaml-scalar.js';

export const formatConfigScalar = (value: string | number | boolean | null): string => {
  if (value === null) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return String(value);
  return patchConfigScalar(value);
};

export const renderPatchEntry = (p: TrimPatch): string => {
  const lines = [`- id: ${yamlScalar(p.id)}`];
  if (p.action === 'disable') {
    lines.push('  disabled: true');
  } else {
    lines.push('  config:');
    for (const [key, value] of Object.entries(p.config ?? {})) {
      lines.push(`    ${key}: ${formatConfigScalar(value)}`);
    }
  }
  return lines.join('\n');
};

/** 同一 id 后者覆盖前者；跳过 agent-default-model；输出顺序按声明中各 id 末次出现位置 */
export const resolveTrimPatches = (trim: TrimProfile): TrimPatch[] => {
  if (!Array.isArray(trim.patches)) {
    throw new Error('结构裁剪 patches 必须是数组');
  }
  const winners = new Map<string, TrimPatch>();
  const lastIndex = new Map<string, number>();
  for (let i = 0; i < trim.patches.length; i++) {
    const p = trim.patches[i]!;
    if (p.id === 'agent-default-model') continue;
    winners.set(p.id, p);
    lastIndex.set(p.id, i);
  }
  return [...lastIndex.entries()].sort((a, b) => a[1] - b[1]).map(([id]) => winners.get(id)!);
};
