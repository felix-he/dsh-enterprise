/**
 * @file 简化 semver 比较
 * @desc main 三段数字 + prerelease，主干语义与 packages/shared/src/util/semver.ts 的 cmpSemver 一致
 *   （插件市场域本地副本，发行物不依赖 @dsh-enterprise/shared）。
 * @author felix-he
 */

/**
 * 比较两个语义化版本
 * @param {string} a 版本一
 * @param {string} b 版本二
 * @returns {number} 负/零/正（a<b / a==b / a>b）
 */
export function cmpSemver(a, b) {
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
  if (!apre) return 1;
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
    } else if (xn !== null) return -1;
    else if (yn !== null) return 1;
    else if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

/**
 * 主版本段是否可比较（三段均为有限数字）
 * @param {string} version 版本字符串
 * @returns {boolean} 可比较时为 true
 */
export function isComparableSemver(version) {
  if (typeof version !== 'string' || version === '') return false;
  const main = version.split('-')[0] ?? '';
  const parts = main.split('.');
  for (let i = 0; i < 3; i++) {
    const n = Number(parts[i] ?? 0);
    if (Number.isNaN(n)) return false;
  }
  return true;
}

/**
 * 插件本机版本与市场最新已发布版本的可比较关系
 * @param {string} installed 本机 package.json version
 * @param {string} latest 目录 latestVersion
 * @returns {number | null} cmpSemver 结果；任一侧不可比较时 null
 */
export function comparePluginVersions(installed, latest) {
  if (!isComparableSemver(installed) || !isComparableSemver(latest)) return null;
  return cmpSemver(installed, latest);
}
