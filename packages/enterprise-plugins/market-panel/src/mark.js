/**
 * @file 市场卡片色块
 * @desc 目录没有条目图标。色块用名称首字，底色由名称哈希出色相后再与宿主表面色混合，
 *   字色用宿主正文色，随外观主题变化，不依赖 color-scheme。
 * @author felix-he
 */

/**
 * 名称到稳定色相（0–359）
 * @param {string} name 条目名称
 * @returns {number} 色相
 */
function markHue(name) {
  let h = 0;
  for (const c of name) h = (h * 33 + c.codePointAt(0)) >>> 0;
  return h % 360;
}

/**
 * 色块上的一个字：有显示名用显示名，否则用机器名
 * @param {string} text 显示名或机器名
 * @returns {string} 首字
 */
function markInitial(text) {
  const chars = [...text];
  return chars[0] || '?';
}

export { markHue, markInitial };
