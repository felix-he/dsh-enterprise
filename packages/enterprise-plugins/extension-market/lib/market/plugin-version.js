/**
 * @file 插件安装状态装饰
 * @desc 浏览/详情/upgradable 与 localAhead 装配（仅 type===plugin 且版本可比较时生效）。
 *   技能仍用字符串不等判定，不经过本模块。
 * @author felix-he
 */
import { comparePluginVersions } from './semver.js';

/**
 * 已安装插件条目：按 semver 装配 upgradable / localAhead（互斥，比不出大小则皆省略）
 * @param {object} entry 待写入的目录行或详情 value 子对象
 * @param {string} installedVersion 本机 package.json version
 * @param {string} latestVersion 目录 latestVersion
 */
export function applyPluginInstallStateFlags(entry, installedVersion, latestVersion) {
  const cmp = comparePluginVersions(installedVersion, latestVersion);
  if (cmp === null) return;
  if (cmp < 0) entry.upgradable = true;
  else if (cmp > 0) entry.localAhead = true;
}

/**
 * 本机版本新于市场已发布版时 plugin_install 拒绝文案（下载前短路）
 * @param {string} installed 本机版本
 * @param {string} latest 目录已发布版本
 * @returns {string} 中文引导句
 */
export function localAheadInstallRejectMessage(installed, latest) {
  return `本机插件 v${installed} 比市场已发布版本 v${latest} 新，市场不提供回退。若要让市场收录这一版，请使用收录更新。`;
}
