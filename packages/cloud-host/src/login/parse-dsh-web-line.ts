/**
 * @file 官方 dsh web 启动行解析
 * @desc 从容器输出中的 `dsh web: http://.../?token=...` 提取官方启动令牌；读不到则返回 null。
 * @author felix-he
 */

const DSH_WEB_LINE = /dsh web:\s*(https?:\/\/\S+)/i;

/**
 * 扫描日志文本，取最后一次匹配的官方 web 启动行中的 token。
 */
export function parseWebLaunchTokenFromLogText(logText: string): string | null {
  const lines = logText.split(/\r?\n/);
  let last: string | null = null;
  for (const line of lines) {
    const match = line.match(DSH_WEB_LINE);
    if (!match?.[1]) continue;
    try {
      const url = new URL(match[1]);
      const token = url.searchParams.get('token');
      if (token) last = token;
    } catch {
      continue;
    }
  }
  return last;
}
