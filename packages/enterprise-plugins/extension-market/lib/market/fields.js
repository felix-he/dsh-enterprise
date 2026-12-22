/**
 * @file 提交字段公共规则
 * @desc 技能/插件两分支字段装配的共用件：元数据文本规整、origin/upstreamRepo 装配与限长
 *   文本策略——显式提供超限即抛中文 Error（用户文本不静默截断），包内声明超限静默截断
 *   （内容耦合：同内容幂等重提字段不变）。
 * @author felix-he
 */

const ORIGIN_VALUES = new Set(['original', 'upstream']);

// 元数据文本规整：非字符串视空，字符串 trim（前后空白容错，保留值内空白）
export function trimMeta(value) {
  return typeof value === 'string' ? value.trim() : '';
}

// origin 装配（两分支同规则）：缺省 original；original 时忽略提供的 upstreamRepo 不发；
// upstream 时必填非空且 ≤512（否则前置拒绝，不发空请求）。违规抛中文 Error。
export function resolveOrigin(meta) {
  const origin = trimMeta(meta?.origin) || 'original';
  if (!ORIGIN_VALUES.has(origin)) {
    throw new Error('origin 仅支持 original（自研）或 upstream（外部来源）');
  }
  if (origin !== 'upstream') return { origin };
  const upstreamRepo = trimMeta(meta?.upstreamRepo);
  if (upstreamRepo === '' || upstreamRepo.length > 512) {
    throw new Error('origin 为 upstream 时必须提供 upstreamRepo（外部仓库或 registry 地址）');
  }
  return { origin, upstreamRepo };
}

// 显式提供文本：非空即限长校验（超限抛中文 Error）；空/缺省返回 undefined（不发该字段）
export function explicitText(value, max, label) {
  const text = trimMeta(value);
  if (text === '') return undefined;
  if (text.length > max) throw new Error(`${label} 超过 ${max} 字符上限`);
  return text;
}

// 包内声明文本：非空即静默截断至 max；空/缺省返回 undefined
export function autoText(value, max) {
  const text = trimMeta(value);
  return text === '' ? undefined : text.slice(0, max);
}
