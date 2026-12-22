/**
 * @file 插件审核机器检查核心
 * @desc publish 机器底线闸门与 admin 详情审核信息面共用的判定核心（纯逻辑 + 解包复用，无路由）：
 *   withExtractedBundle 把登记 tar 解包到临时目录（mkdtemp → extractTar → 回调 → rm 兜底清理，
 *   镜像 preset 上传闸门的解包先例）；reviewPluginVersion 按包 sha256 进程内缓存解包产物
 *   （violations + dshhub，不缓存 satisfied / 解包失败），锚由调用方每请求查一次后传入重算
 *   compatibilityCheck。判定口径：
 *   只有机器可判定的否定（红线违例、可解析且锚越界）才构成阻塞，未声明 / 不可解析 / 无锚 /
 *   解包失败一律无法判定不阻塞。semver 范围求值为服务端本地实现（空格分隔比较器合取，
 *   比较语义复用 shared cmpSemver，不引第三方 semver 库）。
 * @author felix-he
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cmpSemver, extractTar, scanRedline } from '@dsh-enterprise/shared';
import type { RedlineViolation } from '@dsh-enterprise/shared';
import { extensionBundleAbsPath } from './store.js';

/** 解包注入（单测计数 unpack，不启库） */
export interface ReviewExtractDeps {
  extractTar?: (tarPath: string, destDir: string) => Promise<void>;
}

let reviewExtractDeps: ReviewExtractDeps = {};

/** 单测：替换解包实现 */
export function setReviewExtractDepsForTest(deps: ReviewExtractDeps | null): void {
  reviewExtractDeps = deps ?? {};
}

/** 单测：清空 sha256 解包缓存 */
export function clearPluginExtractCacheForTest(): void {
  pluginExtractCache.clear();
}

interface PluginExtractCacheEntry {
  violations: RedlineViolation[];
  dshhub: Record<string, unknown> | null;
}

const pluginExtractCache = new Map<string, PluginExtractCacheEntry>();

/**
 * 兼容性判定结构（admin 详情审核信息面的呈现契约）：anchor null=无版本锚 / range null=未声明 /
 * parsed false=已声明但机器不可解析 / satisfied null=无法判定 | false=锚越界 | true=通过
 */
export interface CompatibilityCheck {
  anchor: string | null;
  range: string | null;
  parsed: boolean;
  satisfied: boolean | null;
}

export type PluginScanStatus = 'clean' | 'violations' | 'unpack_failed';

/**
 * 解包与违例清单分类为详情 scan 字段（上架闸门仍只看 violations.length）
 */
export function classifyPluginScan(
  extracted: boolean,
  violations: RedlineViolation[],
): PluginScanStatus {
  if (!extracted) return 'unpack_failed';
  if (violations.length > 0) return 'violations';
  return 'clean';
}

/**
 * 插件版本机器检查结果：publish 闸门的判定输入，亦为 admin 详情审核信息面的数据承载
 */
export interface PluginVersionReview {
  scan: PluginScanStatus;
  violations: RedlineViolation[]; // 红线违例清单（空即通过）
  dshhub: Record<string, unknown> | null; // 主包元数据原样（displayName/compatibility/permissions.network 等）；null = 不可得
  compatibilityCheck: CompatibilityCheck;
}

/**
 * 解包扩展 tar 至临时目录并执行回调（审核检查的解包复用层）：mkdtemp → extractTar → 回调 →
 * rm 兜底清理。tar 源为盘上登记文件（DB 相对路径 → 绝对路径），解包目标内不落 tar 本体（与
 * preset 上传通道先落盘 buffer 再解的形态不同）；回调抛错也先清理再传播原错误。
 * @param bundleRelPath 相对 DATA_DIR 的 tar 落盘路径（extensionVersions.bundlePath 原值）
 * @param fn 消费解包根目录的回调（红线扫描 / 主包读取均以解包根为基准）
 * @returns 回调返回值
 */
export async function withExtractedBundle<T>(
  bundleRelPath: string,
  fn: (extractedDir: string) => Promise<T>,
  deps?: ReviewExtractDeps,
): Promise<T> {
  const doExtract = deps?.extractTar ?? reviewExtractDeps.extractTar ?? extractTar;
  const extractedDir = await mkdtemp(join(tmpdir(), 'extension-review-'));
  try {
    await doExtract(extensionBundleAbsPath(bundleRelPath), extractedDir);
    // return await（非裸 return）：finally 清理须在回调结算后执行，rm 不得与回调并发
    return await fn(extractedDir);
  } finally {
    await rm(extractedDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * 读取解包根下主包 package.json 的 dshhub 对象（插件 tar 布局：主包 package.json 落 tar 根）。
 * 文件不存在（技能 tar 无 package.json）、JSON 不可解析、无 dshhub 键或值非对象（数组非
 * 元数据对象）→ null——null 即「未声明」路径的统一形态。
 * @param extractedDir 解包根目录
 * @returns dshhub 对象原样返回；不可得返回 null
 */
export async function readMainDshhub(
  extractedDir: string,
): Promise<Record<string, unknown> | null> {
  let pkg: unknown;
  try {
    pkg = JSON.parse(await readFile(join(extractedDir, 'package.json'), 'utf8'));
  } catch {
    return null;
  }
  if (typeof pkg !== 'object' || pkg === null) return null;
  const dshhub = (pkg as Record<string, unknown>).dshhub;
  if (typeof dshhub !== 'object' || dshhub === null || Array.isArray(dshhub)) return null;
  return dshhub as Record<string, unknown>;
}

// 单个范围比较器：操作符（>=/>/<=/</=，可选）+ 宽松 semver 操作数（与插件版本校验同规则）；
// 裸版本（无操作符）= 精确匹配
const COMPARATOR_RE = /^(>=|>|<=|<|=)?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;

/**
 * semver 范围求值（空格分隔比较器合取）：全部比较器满足 → true；任一不满足 → false；range
 * 空串/纯空白或任何比较器非法 → null（不可解析，与 false 越界严格区分——null 不下结论，
 * false 是机器可判定的否定）。prerelease 排序语义由 shared cmpSemver 承担。
 * @param version 待判版本（如企业桌面版本锚）
 * @param range 空格分隔的范围串（如 ">=0.2.0-rc.1 <0.3.0-0"）
 * @returns true 全满足 / false 越界 / null 不可解析
 */
export function satisfiesSemverRange(version: string, range: string): boolean | null {
  const trimmed = range.trim();
  if (trimmed.length === 0) return null;
  let satisfied = true;
  for (const comparator of trimmed.split(/\s+/)) {
    const m = COMPARATOR_RE.exec(comparator);
    if (!m) return null; // 非法优先于不满足：含非法比较器的整串不可下结论
    const op = m[1] ?? '';
    const cmp = cmpSemver(version, m[2]!);
    let ok: boolean;
    if (op === '>=') ok = cmp >= 0;
    else if (op === '>') ok = cmp > 0;
    else if (op === '<=') ok = cmp <= 0;
    else if (op === '<') ok = cmp < 0;
    else ok = cmp === 0; // '=' 与裸版本（op 为空串）均 = 精确匹配
    if (!ok) satisfied = false; // 不短路：后续比较器仍须校验合法性（非法 → null 而非 false）
  }
  return satisfied;
}

/**
 * 兼容性判定矩阵：主包 dshhub.compatibility.dsh 范围串 × 企业桌面版本锚。未声明（无 dshhub /
 * 无 compatibility 子对象 / dsh 缺失或空串）→ range null + parsed true + satisfied null（parsed
 * true 表示无需解析）；dsh 为非字符串值 → 已声明但机器不可解析（parsed false，人工判定）；
 * 有声明串且锚缺失 → satisfied null（无锚无法判定），parsed 反映求值器可解析性；可解析且锚
 * 越界 → satisfied false（唯一的机器可判定否定）。compatibility 内其余键（node 等）不消费。
 * @param dshhub 主包 dshhub 对象（readMainDshhub 产物，可为 null）
 * @param anchor 企业桌面版本锚（latestArtifactDesktopVersion 产物，可为 null）
 * @returns range（声明原串或 null）/ parsed（机器是否解析得了）/ satisfied（判定结论或 null）
 */
export function evaluateCompatibility(
  dshhub: Record<string, unknown> | null,
  anchor: string | null,
): { range: string | null; parsed: boolean; satisfied: boolean | null } {
  const compatibility = dshhub?.compatibility;
  if (typeof compatibility !== 'object' || compatibility === null) {
    return { range: null, parsed: true, satisfied: null };
  }
  const dsh = (compatibility as Record<string, unknown>).dsh;
  if (dsh === undefined || dsh === '') {
    return { range: null, parsed: true, satisfied: null };
  }
  if (typeof dsh !== 'string') {
    return { range: null, parsed: false, satisfied: null };
  }
  // 有声明串：锚缺失时以空版本求值——只取可解析性，满足性不判（无锚无法判定）
  const result = satisfiesSemverRange(anchor ?? '', dsh);
  if (anchor === null) {
    return { range: dsh, parsed: result !== null, satisfied: null };
  }
  return result === null
    ? { range: dsh, parsed: false, satisfied: null }
    : { range: dsh, parsed: true, satisfied: result };
}

async function extractPluginBundle(
  bundleRelPath: string,
  sha256: string,
  deps?: ReviewExtractDeps,
): Promise<{
  extracted: boolean;
  violations: RedlineViolation[];
  dshhub: Record<string, unknown> | null;
}> {
  const cached = pluginExtractCache.get(sha256);
  if (cached) {
    return { extracted: true, violations: cached.violations, dshhub: cached.dshhub };
  }

  let extracted = false;
  try {
    return await withExtractedBundle(
      bundleRelPath,
      async (extractedDir) => {
        extracted = true;
        const violations = scanRedline(extractedDir);
        const dshhub = await readMainDshhub(extractedDir);
        pluginExtractCache.set(sha256, { violations, dshhub });
        return { extracted: true, violations, dshhub };
      },
      deps,
    );
  } catch (err) {
    if (extracted) throw err;
    return { extracted: false, violations: [], dshhub: null };
  }
}

/**
 * 插件版本机器检查（publish 闸门与 admin 版本 review 端点共用）：按 sha256 命中缓存则跳过
 * 解包，用调用方传入的桌面锚重算 compatibilityCheck。解包失败不写入缓存。
 * @param bundleRelPath 相对 DATA_DIR 的 tar 落盘路径
 * @param sha256 包指纹（缓存键）
 * @param anchor 本请求桌面版本锚（每请求查一次，不在解包回调内查库）
 */
export async function reviewPluginVersion(
  bundleRelPath: string,
  sha256: string,
  anchor: string | null,
  deps?: ReviewExtractDeps,
): Promise<PluginVersionReview> {
  const content = await extractPluginBundle(bundleRelPath, sha256, deps);
  if (!content.extracted) {
    return {
      scan: classifyPluginScan(false, []),
      violations: [],
      dshhub: null,
      compatibilityCheck: { anchor: null, range: null, parsed: true, satisfied: null },
    };
  }
  const evaluation = evaluateCompatibility(content.dshhub, anchor);
  return {
    scan: classifyPluginScan(true, content.violations),
    violations: content.violations,
    dshhub: content.dshhub,
    compatibilityCheck: {
      anchor,
      range: evaluation.range,
      parsed: evaluation.parsed,
      satisfied: evaluation.satisfied,
    },
  };
}
