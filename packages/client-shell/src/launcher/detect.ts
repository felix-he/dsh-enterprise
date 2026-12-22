/**
 * @file 启动器启动时检测（双时点）
 * @desc 登录前匿名拉企业 feed stable.yml（桌面新版信号）+ 登录后 entitlement 信号
 *   （revision / artifact.desktopVersion）比对本地 sync-state / 本机桌面 / 本地锚 →
 *   场景决策矩阵 decide()（纯函数）。检测永不抛错——任一信号失败降级为 null，
 *   不阻断启动（检测失败降级）；网络访问注入式（DetectDeps），沿用 flow.ts FlowDeps 纪律。
 * @author felix-he
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cmpSemver, DESKTOP_FEED_MANIFEST_STABLE } from '@dsh-enterprise/shared';
import { HOME_DIR, type ShellConfig } from '../config.js';

export { readSyncState, type SyncState } from '../sync/command.js';

// 检测依赖（注入式：单测桩替不触网 / 启动器接线真实实现）
export interface DetectDeps {
  fetch?: typeof fetch;
}

// 企业 feed 最新版单值（登录前检测 + 分步升级场景 B 下载参数）
export interface FeedLatest {
  version: string;
  exeFile: string; // files[].url 相对文件名（下载地址 = <serverUrl>/updates/feeds/win-x64/<exeFile>）
  exeSha512: string; // base64（下载后实算比对）
  exeSize: number;
}

/**
 * 登录前检测：匿名拉企业 feed stable.yml（无会话——feed 通道本就匿名，electron-updater 同语义）。
 * 拉取/解析/坏结构一律 null（检测降级，不抛错）
 * @param serverUrl 企业 server 地址
 * @param deps 注入式依赖（fetch 可桩替）
 * @returns 企业 feed 最新版单值；不可得返回 null
 */
export async function fetchFeedLatest(
  serverUrl: string,
  deps?: DetectDeps,
): Promise<FeedLatest | null> {
  const doFetch = deps?.fetch ?? fetch;
  try {
    const url = `${serverUrl.replace(/\/+$/, '')}/updates/feeds/win-x64/${DESKTOP_FEED_MANIFEST_STABLE}`;
    const res = await doFetch(url, { signal: AbortSignal.timeout(10_000), redirect: 'follow' });
    if (!res.ok) return null;
    return parseFeedLatest(await res.text());
  } catch {
    return null;
  }
}

/**
 * 标量：剥引号（renderFeedYml 对 releaseDate 等风险值加单引号）、纯数字转 number
 * @param v 值文本
 * @returns 解析后的标量；空值返回 null
 */
function parseScalar(v: string): string | number | null {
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

/**
 * 企业 stable.yml 定向解析：仅解析本服务端 renderFeedYml 生成的已知形态（顶层 `key: value`
 * 标量 + files 列表 `  - url:` / `    sha512:` / `    size:`，缩进 2、LF）——按行解析的 YAML
 * 子集，非通用 YAML 解析器（官方上游的折叠块标量等形态不经此通道，server 登记侧已改写为
 * 相对文件名的简单标量）。缺 version / exe 条目 / sha512 → null（无从判定或无从校验下载）
 * @param text feed 文本
 * @returns 企业 feed 最新版单值；结构不完整返回 null
 */
function parseFeedLatest(text: string): FeedLatest | null {
  const root: Record<string, unknown> = {};
  const entries: Record<string, unknown>[] = [];
  let entry: Record<string, unknown> | null = null; // 当前 files 列表项
  for (const raw of text.split(/\r?\n/)) {
    const lineIndent = raw.length - raw.trimStart().length;
    const content = raw.trim();
    if (content === '' || content.startsWith('#')) continue;
    const item = /^-\s+(.*)$/.exec(content);
    const body = item ? item[1]! : content;
    if (item) {
      entry = {};
      entries.push(entry);
    } else if (lineIndent === 0) {
      entry = null; // 回到顶层，列表项作用域结束
    }
    const holder = item ? entry! : (entry ?? root); // 深缩进行归属当前列表项
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(body);
    if (!kv) continue; // 无法识别的行跳过
    if (kv[1] === 'files' && kv[2]!.trim() === '') continue; // 列表标记行
    holder[kv[1]!] = parseScalar(kv[2]!);
  }

  const version = typeof root.version === 'string' ? root.version.trim() : '';
  if (!version) return null;
  const exe = entries.find((f) => typeof f.url === 'string' && /\.exe$/i.test(f.url));
  if (!exe || typeof exe.url !== 'string') return null;
  const sha512 =
    typeof exe.sha512 === 'string'
      ? exe.sha512
      : typeof root.sha512 === 'string'
        ? root.sha512
        : '';
  if (!sha512) return null;
  const size =
    typeof exe.size === 'number' ? exe.size : typeof root.size === 'number' ? root.size : 0;
  return { version, exeFile: exe.url, exeSha512: sha512, exeSize: size };
}

/**
 * 本机桌面版本（runtime.json；读取形态与 sync 强校验 / start 守卫同源）——缺失/不可读/坏格式 → null
 * @param cfg 壳配置
 * @returns 本机桌面版本；不可得返回 null
 */
export function readLocalDesktopVersion(cfg: ShellConfig): string | null {
  try {
    return (
      (JSON.parse(readFileSync(cfg.desktopRuntimeJson, 'utf8')) as { desktopVersion?: string })
        .desktopVersion ?? null
    );
  } catch {
    return null;
  }
}

/**
 * 本地版本锚（HOME_DIR/build-manifest.json 的 desktopVersion，sync 物化）——未锁版本/缺失/不可读 → null
 * @returns 本地版本锚；不可得返回 null
 */
export function readLocalAnchor(): string | null {
  try {
    return (
      (
        JSON.parse(readFileSync(join(HOME_DIR, 'build-manifest.json'), 'utf8')) as {
          desktopVersion?: string | null;
        }
      ).desktopVersion ?? null
    );
  } catch {
    return null;
  }
}

// 场景决策矩阵输入（各信号 null = 不可得：检测失败降级 / 首启无基线）
export interface DetectSignals {
  feedVersion: string | null; // 企业 feed 最新桌面版本（登录前匿名）
  localDesktop: string | null; // 本机桌面版本（runtime.json）
  anchor: string | null; // 本地版本锚（build-manifest.json desktopVersion）
  localRevision: number | null; // 本地 sync-state revision（null = 首启基线）
  localArtifactVersion: string | null; // 本地 sync-state artifactVersion
  entRevision: number | null; // 服务端 entitlement revision
  entArtifactVersion: string | null; // 服务端 entitlement artifact.version
  entArtifactDesktopVersion: string | null; // 服务端 entitlement artifact.desktopVersion
}

// 决策输出（五场景）：
// completion 补齐态（桌面已升未 sync，"只升桌面"是暂态，不可拒）/ desktop 场景 B（桌面新版）/
// content 场景 A（纯内容更新）/ locked 内容锁定（单线供给：新内容要求更高桌面版本）/
// none 无更新（含首启基线与全 null 检测失败）
export type DetectDecision =
  | { scenario: 'completion'; completable: boolean | null } // completable：新发行物是否适配本机已升桌面（null = ent 信号不可得）
  | { scenario: 'desktop' }
  | { scenario: 'content' }
  | { scenario: 'locked' }
  | { scenario: 'none' };

/**
 * 场景决策矩阵（纯函数）：优先级 completion > desktop > content/locked > none
 * @param input 双时点检测信号（null = 不可得）
 * @returns 五场景决策（completion / desktop / content / locked / none）
 */
export function decide(input: DetectSignals): DetectDecision {
  // 补齐态：本机桌面已超出本地锚（场景 B 第一段完成后中途退出）——优先于一切：
  // 版本锚阻断强制补齐，先补齐 sync 再谈新升级
  if (
    input.anchor != null &&
    input.localDesktop != null &&
    cmpSemver(input.localDesktop, input.anchor) > 0
  ) {
    return {
      scenario: 'completion',
      completable:
        input.entArtifactDesktopVersion == null
          ? null
          : input.entArtifactDesktopVersion === input.localDesktop,
    };
  }
  // 场景 B：feed 有更新桌面（登录前匿名信号；feed 不可达 → 不进本场景，检测降级）
  if (
    input.feedVersion != null &&
    input.localDesktop != null &&
    cmpSemver(input.feedVersion, input.localDesktop) > 0
  ) {
    return { scenario: 'desktop' };
  }
  // 内容变化：revision 或发行物版本任一可比对且不同（双侧信号齐备才判定——首启 localRevision=null 不误报）
  const contentChanged =
    (input.entRevision != null &&
      input.localRevision != null &&
      input.entRevision !== input.localRevision) ||
    (input.entArtifactVersion != null &&
      input.localArtifactVersion != null &&
      input.entArtifactVersion !== input.localArtifactVersion);
  if (contentChanged) {
    // 内容锁定：新内容要求更高桌面版本（本机更低）——不执行 sync（防 desktopVersion 硬校验
    // 失败误报），单线供给：已物化内容继续可用。桌面可达更新时已优先判场景 B（升桌面即解锁）。
    const incompatible =
      input.entArtifactDesktopVersion != null &&
      input.localDesktop != null &&
      cmpSemver(input.entArtifactDesktopVersion, input.localDesktop) > 0;
    if (incompatible) return { scenario: 'locked' };
    return { scenario: 'content' };
  }
  return { scenario: 'none' };
}
