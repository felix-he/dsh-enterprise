/**
 * @file 云 home 同站桥页跳转
 * @desc 入口 URL 只放在桥页 hash，避免 token 进入监督进程访问日志查询串。
 * @author felix-he
 */

/**
 * 拼出桥页地址：bridge 为监督进程 /entry-bridge，hash 为 encode 后的官方入口 URL
 */
export function cloudHomeEntryHref(bridge: string, entryUrl: string): string {
  return `${bridge}#${encodeURIComponent(entryUrl)}`;
}
