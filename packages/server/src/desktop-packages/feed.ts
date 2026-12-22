/**
 * @file 官方桌面 feed 拉取与解析
 * @desc 官方版本检测 + 自动下载登记：出站拉取官方 stable.yml + 定向解析 + 登记用 ymlData 生成；
 *   官方 feed 基址为固定常量。官方 yml 两种形态均须兼容：
 *   ① 简单 `key: value`（官方/企业手写 yml，files[].url 为相对文件名）；
 *   ② 折叠块标量 `key: >-` + 续行（官方 feed 形态，files[].url 为绝对 URL，指向 /dsh-desk/bin/win-x64/）。
 *   解析器与 import-desktop-stock.ts 同思路但补齐块标量；登记侧 files[].url 一律改写为
 *   相对文件名（feed 登记驱动的渲染语义）。
 * @author felix-he
 */
import { DESKTOP_FEED_CHANNEL_STABLE, DESKTOP_FEED_MANIFEST_STABLE } from '@dsh-enterprise/shared';

export const OFFICIAL_FEED_BASE_URL = 'https://download.deepseek.com/dsh-desk/feeds/win-x64/';

let officialFeedBaseTestOverride: string | undefined;

/** verify 脚本与单测临时换 feed 源；生产不调用 */
export function setOfficialFeedBaseForTests(url: string | undefined): void {
  officialFeedBaseTestOverride = url;
}

/**
 * 官方 feed 基址（尾斜杠规整）；测试可传入覆盖基址
 * @param feedBaseUrl 可选覆盖（仅测试）
 * @returns feed 基址 URL
 */
export function officialFeedBase(feedBaseUrl?: string): string {
  const base = feedBaseUrl ?? officialFeedBaseTestOverride ?? OFFICIAL_FEED_BASE_URL;
  return `${base.replace(/\/+$/, '')}/`;
}

/**
 * 单值标量：剥引号、纯数字转 number（对齐 import-desktop-stock 语义；size 等数值参与登记）
 * @param v 标量文本
 * @returns 解析值
 */
function parseScalar(v: string): unknown {
  const s = v.trim();
  if (s === '') return null;
  if (
    s.length > 1 &&
    ((s.startsWith("'") && s.endsWith("'")) || (s.startsWith('"') && s.endsWith('"')))
  ) {
    return s.slice(1, -1);
  }
  return /^\d+$/.test(s) ? Number(s) : s;
}

interface PendingBlock {
  holder: Record<string, unknown>;
  key: string;
  folded: boolean; // > 折叠（续行空格连接）/ | 字面（续行换行连接）
  indent: number; // key 所在列，续行缩进必须更深
  lines: string[];
}

/**
 * electron-builder feed yml 定向解析：顶层标量 + files 列表（- url/sha512/size）；
 * 尽力保留未知行；files: 空值仅作列表标记不落 root（有条目时回填）
 * @param text yml 文本
 * @returns 解析结构（files 有条目时挂 root.files）
 */
export function parseFeedYml(text: string): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  const files: Record<string, unknown>[] = [];
  let entry: Record<string, unknown> | null = null; // 当前 files 列表项
  let block: PendingBlock | null = null; // 待续行的块标量

  const closeBlock = (): void => {
    if (!block) return;
    block.holder[block.key] =
      block.lines.length === 0 ? '' : block.lines.join(block.folded ? ' ' : '\n');
    block = null;
  };

  for (const raw of text.split(/\r?\n/)) {
    const lineIndent = raw.length - raw.trimStart().length;
    if (block) {
      // 块标量续行：缩进深于 key 列（或空行）归属当前块
      if (raw.trim() === '' || lineIndent > block.indent) {
        if (raw.trim() !== '') block.lines.push(raw.trim());
        continue;
      }
      closeBlock();
    }
    const content = raw.trim();
    if (content === '' || content === '---' || content === '...' || content.startsWith('#'))
      continue;

    // `- ` 前缀 → 新 files 列表项；其余行按缩进归属：0 列回顶层（列表项作用域结束），深缩进续属当前项
    const item = /^-\s+(.*)$/.exec(content);
    const body = item ? item[1]! : content;
    let holder: Record<string, unknown>;
    if (item) {
      entry = {};
      files.push(entry);
      holder = entry;
    } else if (lineIndent === 0) {
      entry = null;
      holder = root;
    } else {
      holder = entry ?? root;
    }

    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(body);
    if (!kv) continue; // 无法识别的行尽力跳过
    const key = kv[1]!;
    const rest = kv[2]!.trim();
    const blockStyle = /^([|>])([+-]?\d*)$/.exec(rest);
    if (blockStyle) {
      // 块标量：key 列 = 行缩进 + 列表项前缀宽度（`- url:` 的 url 实际在 2 列之后）
      block = {
        holder,
        key,
        folded: blockStyle[1] === '>',
        indent: lineIndent + (content.length - body.length),
        lines: [],
      };
      continue;
    }
    if (key === 'files' && rest === '') continue; // 列表标记行
    holder[key] = parseScalar(rest);
  }
  closeBlock();
  if (files.length > 0) root.files = files;
  return root;
}

/**
 * url → 文件名（files[].url 改写相对名用）：绝对/相对 url 取末段，剥 query/fragment
 * @param url 下载地址
 * @returns 文件名
 */
export function urlToFileName(url: string): string {
  const clean = (url.split(/[?#]/, 1)[0] ?? '').replace(/\/+$/, '');
  return clean.slice(clean.lastIndexOf('/') + 1) || url;
}

export interface OfficialLatest {
  version: string;
  fileName: string; // exe 基础名（落盘名 + 登记 ymlData files[].url 相对名）
  downloadUrl: string; // 绝对下载地址（官方 yml 为绝对 url；相对 url 则基于 feed 基址解析）
  sha512: string; // base64（官方 feed 声明值，下载后实算比对）
  size: number | null; // 官方声明 size（缺失容忍：登记以实测为准）
  releaseDate: string | null;
  yml: Record<string, unknown>; // 解析后的官方 yml 原始结构（ymlData 生成源）
}

/**
 * 出站拉官方 stable.yml → 解析最新版单值；超时 10s，失败/坏结构显式抛错（不静默）
 * @returns 版本 / exe 文件名 / 下载地址 / sha512 / size / yml 原始结构
 * @throws 响应异常 / 结构缺项
 */
export async function fetchOfficialLatest(): Promise<OfficialLatest> {
  const res = await fetch(new URL(DESKTOP_FEED_MANIFEST_STABLE, officialFeedBase()), {
    signal: AbortSignal.timeout(10_000),
    redirect: 'follow',
  });
  if (!res.ok) throw new Error(`官方升级源响应异常：HTTP ${res.status}`);
  const yml = parseFeedYml(await res.text());

  const version = yml.version == null ? '' : String(yml.version).trim();
  if (!version) throw new Error(`官方 ${DESKTOP_FEED_MANIFEST_STABLE} 缺少 version`);
  const entries = Array.isArray(yml.files) ? (yml.files as Record<string, unknown>[]) : [];
  const exe = entries.find((f) => typeof f.url === 'string' && /\.exe$/i.test(f.url));
  if (!exe || typeof exe.url !== 'string')
    throw new Error(`官方 ${DESKTOP_FEED_MANIFEST_STABLE} files[] 缺少 exe 条目（url）`);
  const sha512 =
    typeof exe.sha512 === 'string' ? exe.sha512 : typeof yml.sha512 === 'string' ? yml.sha512 : '';
  if (!sha512)
    throw new Error(
      `官方 ${DESKTOP_FEED_MANIFEST_STABLE} 缺少 sha512（files[] 与顶层均无），无法校验下载`,
    );

  // 下载地址：绝对 url 原样；相对文件名则基于 feed 基址解析（electron-updater 同语义）
  const downloadUrl = /^https?:\/\//i.test(exe.url)
    ? exe.url
    : new URL(exe.url, officialFeedBase()).toString();
  let fileName = urlToFileName(downloadUrl);
  if (!/^[0-9A-Za-z][0-9A-Za-z._-]*$/.test(fileName)) fileName = `${version}-win-x64.exe`; // 非安全名兜底
  const size =
    typeof exe.size === 'number' ? exe.size : typeof yml.size === 'number' ? yml.size : null;
  return {
    version,
    fileName,
    downloadUrl,
    sha512,
    size,
    releaseDate: typeof yml.releaseDate === 'string' ? yml.releaseDate : null,
    yml,
  };
}

/**
 * 官方 yml → 登记用 ymlData（feed 登记驱动的渲染源）：files[].url/path 改写相对文件名
 * （企业 feed 自托管），sha512/size 用登记实测值，version/releaseDate/channel/publisherName
 * 等其余行原样保留
 * @param latest 官方最新版解析值
 * @param sha512 登记（下载后）实测值
 * @param size 登记（下载后）实测值
 * @returns 登记用 ymlData
 */
export function buildOfficialYmlData(
  latest: OfficialLatest,
  sha512: string,
  size: number | null,
): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(latest.yml)) {
    if (k === 'files' || k === 'path' || k === 'sha512' || k === 'size') continue; // 由系统改写
    data[k] = v;
  }
  data.version = latest.version;
  data.path = latest.fileName;
  data.sha512 = sha512;
  if (size != null) data.size = size;
  data.files = (Array.isArray(latest.yml.files) ? latest.yml.files : []).map((f) => {
    if (f == null || typeof f !== 'object') return f;
    const copy = { ...(f as Record<string, unknown>) };
    if (typeof copy.url === 'string') copy.url = urlToFileName(copy.url); // 绝对/相对一律改写相对名
    if (copy.url === latest.fileName) {
      copy.sha512 = sha512; // exe 条目对齐登记实测值（blockmap 等伴生条目仅改写文件名，校验值保持官方声明）
      if (size != null) copy.size = size;
    }
    return copy;
  });
  if (data.channel == null || data.channel === '') data.channel = DESKTOP_FEED_CHANNEL_STABLE;
  return data;
}

/**
 * 登记 ymlData → stable.yml 文本渲染（feed 登记驱动；形态：缩进 2、LF、files[].url 相对文件名）。
 * 字段序：version → files → 其余键按登记存储序尾随；null 值跳过（yml 无 null 标量惯例）。
 * 字符串仅在会被 YAML 误读时加单引号（数字/布尔/时间戳形态、特殊起始字符、含「: 」等结构歧义）——
 * 与官方/手写 yml 形态一致：version/sha512/文件名/channel 裸输出，releaseDate 引号包裹
 * @param ymlData 登记存储的 ymlData
 * @returns yml 文本
 */
export function renderFeedYml(ymlData: Record<string, unknown>): string {
  const lines: string[] = [];
  const scalar = (key: string, value: unknown): void => {
    if (value == null) return;
    lines.push(`${key}: ${formatYmlScalar(value)}`);
  };
  scalar('version', ymlData.version);
  if (Array.isArray(ymlData.files)) {
    lines.push('files:');
    for (const f of ymlData.files) {
      if (f == null || typeof f !== 'object') continue;
      let first = true; // 列表项首行「  - 」前缀，其余行 4 空格缩进
      for (const [k, v] of Object.entries(f as Record<string, unknown>)) {
        if (v == null) continue;
        lines.push(`${first ? '  - ' : '    '}${k}: ${formatYmlScalar(v)}`);
        first = false;
      }
    }
  }
  for (const [k, v] of Object.entries(ymlData)) {
    if (k === 'version' || k === 'files') continue;
    scalar(k, v);
  }
  return `${lines.join('\n')}\n`;
}

/**
 * 标量渲染：数字/布尔裸输出，字符串按「会被 YAML 误读」的风险决定是否加单引号
 * @param value 标量值
 * @returns yml 文本片段
 */
function formatYmlScalar(value: unknown): string {
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  const s = String(value);
  const risky =
    s === '' ||
    /^(?:true|false|null|yes|no|on|off|~)$/i.test(s) ||
    /^[-+]?(\d[\d_]*)(\.\d*)?([eE][-+]?\d+)?$/.test(s) || // 数字形态
    /^0x[0-9a-fA-F]+$/.test(s) ||
    /^\d{4}-\d{1,2}-\d{1,2}([Tt ].*)?$/.test(s) || // 日期/时间戳形态（官方 releaseDate 加引号先例）
    /^[-?:,[\]{}#&*!|>'"%@`]/.test(s) || // 结构歧义起始字符
    /:\s/.test(s) ||
    /\s#/.test(s) ||
    /^\s|\s$/.test(s);
  return risky ? `'${s.replaceAll("'", "''")}'` : s;
}
