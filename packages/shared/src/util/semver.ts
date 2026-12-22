/**
 * @file 简化 semver 比较
 * @desc main 三段数字 + prerelease，主干语义对齐 semver 规范；消费方：server desktop-packages 域
 *   （官方最新版 vs current 对比、发布 behind 拦截、feed 漂移三态）+ client-shell 启动器检测决策矩阵
 * @author felix-he
 */

/**
 * 比较两个语义化版本
 * @param a 版本一
 * @param b 版本二
 * @returns 负/零/正（a<b / a==b / a>b）
 */
export function cmpSemver(a: string, b: string): number {
  const ap = a.split('-');
  const bp = b.split('-');
  const an = (ap[0] ?? '').split('.').map(Number);
  const bn = (bp[0] ?? '').split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (an[i] ?? 0) - (bn[i] ?? 0);
    if (!Number.isNaN(d) && d !== 0) return d;
  }
  const apre = ap[1] ?? '';
  const bpre = bp[1] ?? '';
  if (!apre && !bpre) return 0;
  if (!apre) return 1; // 无 prerelease > 有
  if (!bpre) return -1;
  const as = apre.split('.');
  const bs = bpre.split('.');
  for (let i = 0; i < Math.max(as.length, bs.length); i++) {
    const x = as[i];
    const y = bs[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const xn = /^\d+$/.test(x) ? Number(x) : null;
    const yn = /^\d+$/.test(y) ? Number(y) : null;
    if (xn !== null && yn !== null) {
      if (xn !== yn) return xn - yn;
    } else if (xn !== null)
      return -1; // 数字标识 < 字母标识
    else if (yn !== null) return 1;
    else if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}
