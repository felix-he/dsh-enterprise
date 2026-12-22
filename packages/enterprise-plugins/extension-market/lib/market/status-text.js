/**
 * @file 市场条目安装状态句
 * @desc 与 plugin_market 工具 render、市场面板 status-text.js 逐字一致。en 活动语言下保持中文。
 * @author felix-he
 */

/**
 * 市场条目安装状态句
 * @param {{installed?: boolean, upgradable?: boolean, localAhead?: boolean, installedVersion?: string, latestVersion?: string}} entry 浏览行或详情 value
 * @returns {string} 与 plugin_market 工具 render 逐字一致
 */
export function marketEntryStatusText(entry) {
  if (!entry.installed) return '未安装';
  if (entry.upgradable === true)
    return `已安装 v${entry.installedVersion} / 最新 v${entry.latestVersion} 可升级`;
  if (entry.localAhead === true)
    return `已安装 v${entry.installedVersion} / 收录 v${entry.latestVersion}，本机更新`;
  return `已安装 v${entry.installedVersion}`;
}
