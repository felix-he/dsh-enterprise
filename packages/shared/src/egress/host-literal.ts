/**
 * @file 插件出站主机字面量校验
 * @desc 只接受主机名或「主机名:端口」；非法则整条提交失败，不静默丢弃。
 * @author felix-he
 */

const HOSTNAME_RE =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

function parsePort(text: string): number | null {
  if (!/^\d+$/.test(text)) return null;
  const n = Number.parseInt(text, 10);
  if (n < 1 || n > 65535) return null;
  return n;
}

/**
 * 校验单条出站主机字面量
 */
export function isValidEgressHostLiteral(raw: string): boolean {
  const t = raw.trim();
  if (t === '' || t === '*' || t === '0.0.0.0') return false;
  if (t.includes('://') || t.includes('/')) return false;
  const parts = t.split(':');
  if (parts.length === 1) {
    const host = parts[0] ?? '';
    return HOSTNAME_RE.test(host);
  }
  if (parts.length === 2) {
    const host = parts[0] ?? '';
    const port = parts[1] ?? '';
    return HOSTNAME_RE.test(host) && parsePort(port) !== null;
  }
  return false;
}

/**
 * 校验出站主机列表；非法返回 null，合法返回去重后的字面量数组
 */
export function validateEgressHostLiterals(input: unknown): string[] | null {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) return null;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of input) {
    if (typeof item !== 'string') return null;
    if (!isValidEgressHostLiteral(item)) return null;
    const literal = item.trim();
    const key = literal.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(literal);
    }
  }
  return out;
}

/**
 * 从 http(s) baseURL 解析出站主机字面量（含显式端口）；解析不到返回 null
 */
export function egressHostLiteralFromUrl(url: string): string | null {
  const trimmed = url.trim();
  if (trimmed === '') return null;
  try {
    const parsed = new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`);
    if (parsed.hostname === '' || parsed.hostname === '0.0.0.0') return null;
    if (parsed.port !== '') {
      return `${parsed.hostname}:${parsed.port}`;
    }
    return parsed.hostname;
  } catch {
    return null;
  }
}
