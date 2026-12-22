/**
 * @file 桌面升级 feed 渠道契约
 * @desc electron-updater 按 app-update.yml 的 channel 拼清单文件名；企业与启动器仅服务 stable.yml。
 * @author TraeCode
 */

/** 正式版渠道清单文件名（官方上游与企业下发路径） */
export const DESKTOP_FEED_MANIFEST_STABLE = 'stable.yml';

/** 企业登记与下发清单正文的 channel 字段值 */
export const DESKTOP_FEED_CHANNEL_STABLE = 'stable';

/**
 * 是否为升级清单请求（非 exe / 其它 yml）
 * @param file 路由 :file 段（已通过安全文件名校验）
 */
export function isDesktopFeedManifest(file: string): boolean {
  return file === DESKTOP_FEED_MANIFEST_STABLE;
}
