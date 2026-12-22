/**
 * @file 云 home 浏览器入口 URL
 * @desc 使用内网可达主机名与登记端口拼装官方 `token` query；不含控制面路径。
 * @author felix-he
 */

/** 拼装员工浏览器可打开的官方 web 入口 URL */
export function buildCloudHomeEntryUrl(browserHost: string, port: number, token: string): string {
  const host = browserHost.trim();
  if (!host || host === '0.0.0.0') {
    throw new Error('invalid_browser_host');
  }
  const base = `http://${host}:${port}/`;
  return `${base}?token=${encodeURIComponent(token)}`;
}
