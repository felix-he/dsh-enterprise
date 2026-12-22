/**
 * @file 企业包封装编排
 * @desc 登记的官方 exe + 构建管线产物（缓存 setup-enterprise.exe / launcher/launcher.exe）+ 烙配置 →
 *   zip 企业包（下载 zip → 解压 → 双击 setup.exe）→ 元数据落库
 *   （revision / enterprise_manifest / branding_snapshot / enterprise_path / sha512 / size）。
 *   契约（包装安装器 packages/client-shell/src/installer/contract.ts 布局，按 zip entry 名对齐）：
 *   setup.exe + payload/bootstrap.json + payload/launcher.exe +
 *   payload/official/<登记 exe basename>（bootstrap 含 officialSetupFile）。
 *   构建缓存文件名仍为 setup-enterprise.exe；仅 zip 对外条目名为 setup.exe。
 *   对升级器呈现 version = 官方桌面版本（yml/feed 侧既有语义；企业包 zip 内不含 yml——yml 属
 *   feed 通道），企业封装修订号只进元数据（revision：首次 = 1，重新封装递增 + 产物替换）。
 *   serverUrl 烙包值 = env ENTERPRISE_SERVER_URL（用户机器可达的企业 server 外部地址）——
 *   每部署环境一包；封装前校验已配置，未配置显式报错指引。
 *   原子性：zip 先写 .part 后 rename 定稿；失败清理 .part 与半成品 zip，不碰旧产物；
 *   同版本旧修订 zip 在新修订落库成功后删除。
 *   启动器 sidecar（自举更新通道）：封装时旁路落盘 launcher-r<revision>.exe（与 zip 内
 *   payload/launcher.exe 同字节，sha512 断言互验），生命周期与 zip 同纪律，
 *   供匿名 /updates/launcher/win-x64/launcher.exe 流式下发（免解压 zip 提取）。
 * @author felix-he
 */
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import { dataAbsPath, dataRelPath } from '../presets/bundle-store.js';
import { Transform } from 'node:stream';
import type { TransformCallback } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { and, eq } from 'drizzle-orm';
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import { db } from '../db/index.js';
import { desktopPackages } from '../db/schema.js';
import { buildEnterpriseExes } from './build.js';

// 契约 zip entry 名（对齐 packages/client-shell/src/installer/contract.ts）
const PKG_WRAPPER_ENTRY = 'setup.exe';
const PKG_PAYLOAD_DIR = 'payload';
const PKG_OFFICIAL_DIR = 'official';
const PKG_LAUNCHER_ENTRY = 'payload/launcher.exe';
const PKG_BOOTSTRAP_ENTRY = 'payload/bootstrap.json';

/**
 * 封装进行中（并发同版本封装防护 → 手动路由 409 / 自动触发跳过）
 */
export class PackagingInProgressError extends Error {
  constructor(version: string) {
    super(`版本 ${version} 的企业包正在封装中，请稍候`);
  }
}

/**
 * 封装状态（列表端点观察面：进行中 / 最近失败原因）
 */
export interface PackagingState {
  inFlight: boolean;
  lastError: string | null;
  lastFinishedAt: string | null;
}
const packagingStates = new Map<string, PackagingState>(); // key = `${platform}/${version}`（单实例内存即可）

export function getPackagingState(platform: string, version: string): PackagingState | null {
  return packagingStates.get(`${platform}/${version}`) ?? null;
}

/**
 * serverUrl 烙包值解析（可注入测试）：未配置 → 显式报错指引；非法（非 http(s)）→ 拒绝
 * @returns 烙包 serverUrl
 * @throws 未配置 / 非法地址
 */
export function resolveBrandingServerUrl(): string {
  const url = (process.env.ENTERPRISE_SERVER_URL ?? '').trim();
  if (!url) {
    throw new Error(
      '未配置 ENTERPRISE_SERVER_URL（用户机器可达的企业 server 外部地址，如 http://192.168.x.x:3000）。' +
        '企业包须烙入 server 地址后才能封装：请在部署环境 .env 配置后重启 server，再触发封装。',
    );
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
      throw new Error('bad protocol');
  } catch {
    throw new Error(`ENTERPRISE_SERVER_URL 不是合法的 http(s) 地址：${url}`);
  }
  return url;
}

/**
 * bootstrap.json 烙写内容（包装安装器 PACKAGE_BOOTSTRAP_FIELDS 契约；
 * LF + 2 空格缩进 JSON，与安装器物化落盘风格一致）
 * @param input 烙写字段
 * @returns json Buffer
 */
export function buildBootstrapBuffer(input: {
  serverUrl: string;
  desktopVersion: string;
  officialSetupFile: string;
}): Buffer {
  return Buffer.from(`${JSON.stringify(input, null, 2)}\n`, 'utf8');
}

export interface ManifestFile {
  name: string; // zip entry 名（契约布局路径）
  sha512: string; // base64（与官方 feed / 登记列同形态）
  size: number;
}

// ── 启动器 sidecar（自举更新通道）──
/**
 * 相对路径从行字段派生（platform/version/revision 均登记值，无请求可控段）——不加 DB 列，schema 不动；
 * 路由侧以 current 行调用本函数定位下发文件（updates/routes.ts 匿名 launcher.exe 端点）
 * @param platform 平台键
 * @param version 桌面版本
 * @param revision 封装修订号
 * @returns 相对 DATA_DIR 路径
 */
export function launcherSidecarRelPath(
  platform: string,
  version: string,
  revision: number,
): string {
  return dataRelPath('desktop-packages', platform, version, `launcher-r${revision}.exe`);
}

/** 企业包 zip 落盘/下载文件名（permalink Content-Disposition basename） */
export function enterpriseZipFileName(version: string, revision: number): string {
  return `dsh-enterprise-${version}-r${revision}.zip`;
}

/** 企业包 zip 相对 DATA_DIR 路径 */
export function enterpriseZipRelPath(platform: string, version: string, revision: number): string {
  return dataRelPath(
    'desktop-packages',
    platform,
    version,
    enterpriseZipFileName(version, revision),
  );
}

/**
 * manifest 内启动器条目定位（清单端点消费）：结构不全/类型不对 → null
 * （调用方按 404 处理：封装不完整 = 无可自举更新内容）
 * @param manifest 企业组成清单
 * @returns 启动器条目；缺失/形态异常返回 null
 */
export function findLauncherManifestEntry(manifest: unknown): ManifestFile | null {
  const files = (manifest as { files?: unknown } | null | undefined)?.files;
  if (!Array.isArray(files)) return null;
  for (const f of files) {
    const m = f as { name?: unknown; sha512?: unknown; size?: unknown } | null;
    if (
      m &&
      m.name === PKG_LAUNCHER_ENTRY &&
      typeof m.sha512 === 'string' &&
      typeof m.size === 'number'
    ) {
      return { name: m.name, sha512: m.sha512, size: m.size };
    }
  }
  return null;
}

export interface PackageOutcome {
  version: string;
  revision: number;
  path: string; // 相对 DATA_DIR
  sha512: string; // zip 整包
  size: number;
  manifest: { files: ManifestFile[] };
  brandingSnapshot: { serverUrl: string; desktopVersion: string; packagedAt: string };
}

/**
 * 全链封装：登记行 → 校验（serverUrl/exe 在位）→ 构建产物 → zip → 元数据落库。
 * 失败抛错（lastError 已入观察面）；不改动既有元数据（旧 zip 保留，下次重试覆盖）
 * @param platform 平台键
 * @param version 桌面版本
 * @returns 版本 / 修订号 / 产物路径 / sha512 / size / 清单 / 烙配置快照
 * @throws PackagingInProgressError 并发同版本封装
 */
export async function packageEnterpriseDesktop(
  platform: string,
  version: string,
): Promise<PackageOutcome> {
  const key = `${platform}/${version}`;
  const state = packagingStates.get(key);
  if (state?.inFlight) throw new PackagingInProgressError(version);
  const st: PackagingState = {
    inFlight: true,
    lastError: null,
    lastFinishedAt: state?.lastFinishedAt ?? null,
  };
  packagingStates.set(key, st);

  let partAbs: string | null = null; // 失败清理游标
  let sidecarPartAbs: string | null = null; // sidecar .part 失败清理游标
  let sidecarFinalized: string | null = null; // sidecar 已定稿路径（DB 落库前失败 → 清半成品）
  try {
    const rows = await db
      .select({
        exePath: desktopPackages.exePath,
        revision: desktopPackages.revision,
        enterprisePath: desktopPackages.enterprisePath,
      })
      .from(desktopPackages)
      .where(and(eq(desktopPackages.version, version), eq(desktopPackages.platform, platform)))
      .limit(1);
    const row = rows[0];
    if (!row) throw new Error(`版本 ${version} 未登记，无法封装`);

    const serverUrl = resolveBrandingServerUrl();
    const exeAbs = dataAbsPath(row.exePath);
    const exeSize = await fileSize(exeAbs, `登记 exe 缺失（${row.exePath}），无法封装`);

    // revision 先行计算：启动器 exe 构建期自烙 '<version>-r<revision>'（服务端清单
    // 端点同形态标识；版本入构建缓存指纹——不同 revision 各自构建，不误用旧 exe）
    const revision = (row.revision ?? 0) + 1; // 首次封装 = 1；重新封装递增
    const built = await buildEnterpriseExes(`${version}-r${revision}`);
    const zipRel = enterpriseZipRelPath(platform, version, revision);
    const zipAbs = dataAbsPath(zipRel);
    partAbs = `${zipAbs}.part`;
    await mkdir(dirname(zipAbs), { recursive: true });
    await rm(partAbs, { force: true }); // 清上次中断残留

    const officialSetupFile = basename(exeAbs);
    const officialZipEntry = `${PKG_PAYLOAD_DIR}/${PKG_OFFICIAL_DIR}/${officialSetupFile}`;
    const bootstrap = buildBootstrapBuffer({
      serverUrl,
      desktopVersion: version,
      officialSetupFile,
    });
    const { sha512, size, files } = await buildZipStreamed(partAbs, [
      { name: PKG_WRAPPER_ENTRY, source: { kind: 'file', path: built.setupExe }, level: 6 },
      { name: officialZipEntry, source: { kind: 'file', path: exeAbs }, level: 0 }, // NSIS/lzma 已压实体，store 直通
      { name: PKG_LAUNCHER_ENTRY, source: { kind: 'file', path: built.launcherExe }, level: 6 },
      { name: PKG_BOOTSTRAP_ENTRY, source: { kind: 'buffer', data: bootstrap }, level: 6 },
    ]);
    const officialEntry = files.find((f) => f.name === officialZipEntry);
    if (!officialEntry || officialEntry.size !== exeSize) {
      throw new Error(`${officialZipEntry} 分块流读数与登记 size 不一致`);
    }

    // ── 启动器 sidecar 旁路落盘（自举更新通道）：与 zip 内 launcher entry 同字节，sha512 断言互验 ──
    const launcherEntry = files.find((f) => f.name === PKG_LAUNCHER_ENTRY);
    if (!launcherEntry) throw new Error(`企业包清单缺失 ${PKG_LAUNCHER_ENTRY}（封装组成异常）`);
    const sidecarAbs = dataAbsPath(launcherSidecarRelPath(platform, version, revision));
    sidecarPartAbs = `${sidecarAbs}.part`;
    await rm(sidecarPartAbs, { force: true }); // 清上次中断残留
    const sidecarSha = await copyFileHashed(built.launcherExe, sidecarPartAbs);
    // 同一源文件两读（zip entry 流 + sidecar 拷贝流）应逐字节一致——断言防源产物中途变更/错位 bug
    if (sidecarSha !== launcherEntry.sha512) {
      throw new Error(
        `启动器 sidecar sha512 与企业包清单条目不一致（实算 ${sidecarSha} ≠ 清单 ${launcherEntry.sha512}）`,
      );
    }
    await rm(sidecarAbs, { force: true }); // Windows rename 不覆盖（同修订重封装防御性清理）
    await rename(sidecarPartAbs, sidecarAbs);
    sidecarPartAbs = null;
    sidecarFinalized = sidecarAbs;

    // 原子定稿：.part → 终名；旧修订 zip 在落库成功后删除（见下）
    await rm(zipAbs, { force: true }); // Windows rename 不覆盖（正常态同修订名不同，防御性清理）
    await rename(partAbs, zipAbs);
    partAbs = null;

    const manifest = { files };
    const brandingSnapshot = {
      serverUrl,
      desktopVersion: version,
      packagedAt: new Date().toISOString(),
    };
    // 旧产物快照（落库前值）：产物替换以快照为准——不依赖 row 对象在 update 之后的取值语义
    // （真实 DB 中 row 是 select 快照不被 update 改写，此处显式快照使两语义一致且更清晰）
    const prevEnterprisePath = row.enterprisePath;
    const prevRevision = row.revision;
    try {
      await db
        .update(desktopPackages)
        .set({
          revision,
          enterpriseManifest: manifest,
          brandingSnapshot,
          enterprisePath: zipRel,
          enterpriseSha512: sha512,
          enterpriseSize: size,
          updatedAt: new Date(),
        })
        .where(and(eq(desktopPackages.version, version), eq(desktopPackages.platform, platform)));
    } catch (err) {
      await rm(zipAbs, { force: true }).catch(() => undefined); // 落库失败：清半成品 zip，不留无元数据孤儿
      throw err;
    }
    // 产物替换：删除旧修订 zip 与旧修订 sidecar（快照值；同修订重入时同名不删）
    if (prevEnterprisePath && prevEnterprisePath !== zipRel) {
      await rm(dataAbsPath(prevEnterprisePath), { force: true }).catch(() => undefined);
    }
    if (prevRevision != null) {
      // revision 严格递增 → 旧修订 sidecar 必为 launcher-r<prevRevision>.exe，与新修订不同名
      await rm(dataAbsPath(launcherSidecarRelPath(platform, version, prevRevision)), {
        force: true,
      }).catch(() => undefined);
    }
    return { version, revision, path: zipRel, sha512, size, manifest, brandingSnapshot };
  } catch (err) {
    st.lastError = err instanceof Error ? err.message : String(err);
    if (partAbs) await rm(partAbs, { force: true }).catch(() => undefined);
    if (sidecarPartAbs) await rm(sidecarPartAbs, { force: true }).catch(() => undefined);
    // sidecar 已定稿但未走到落库成功（zip 定稿/DB 更新失败）→ 清半成品，不留无元数据孤儿
    if (sidecarFinalized) await rm(sidecarFinalized, { force: true }).catch(() => undefined);
    throw err;
  } finally {
    st.inFlight = false;
    st.lastFinishedAt = new Date().toISOString();
  }
}

/**
 * 自动触发（自动纳入 official-include 校验成功后 / 手工上传登记后）：
 * 从不抛错（fire-and-forget 安全）；已封装过（revision ≥ 1）则跳过——同版本重触发不产生新修订
 * （重新封装语义专属手动端点）；失败记入观察面 + 日志，列表端点可查
 * @param platform 平台键
 * @param version 桌面版本
 * @param log 日志接口
 */
export async function autoPackageIfFresh(
  platform: string,
  version: string,
  log: { info: (obj: unknown, msg: string) => void; error: (obj: unknown, msg: string) => void },
): Promise<void> {
  try {
    const rows = await db
      .select({ revision: desktopPackages.revision })
      .from(desktopPackages)
      .where(and(eq(desktopPackages.version, version), eq(desktopPackages.platform, platform)))
      .limit(1);
    if (!rows[0] || rows[0].revision != null) return; // 未登记（已清理）或已封装：跳过
    const outcome = await packageEnterpriseDesktop(platform, version);
    log.info(
      { version, revision: outcome.revision, path: outcome.path },
      'desktop-packages 企业包自动封装完成',
    );
  } catch (err) {
    if (err instanceof PackagingInProgressError) return; // 在途任务持有进度，不重复报错
    log.error({ err, version }, 'desktop-packages 企业包自动封装失败（可手动重新封装重试）');
  }
}

/**
 * 登记 exe 在位校验（stat），缺失给可操作的中文错误
 * @param path 文件路径
 * @param missingMsg 缺失时的错误文案
 * @returns 字节数
 * @throws 缺失时抛 missingMsg
 */
async function fileSize(path: string, missingMsg: string): Promise<number> {
  try {
    return (await stat(path)).size;
  } catch {
    throw new Error(missingMsg);
  }
}

/**
 * sidecar 流式拷贝 + sha512 实算（4MB 分块，内存有界——与 zip 构建/官方下载同款流式纪律）
 * @param src 源文件
 * @param dest 目标文件
 * @returns base64 sha512
 */
async function copyFileHashed(src: string, dest: string): Promise<string> {
  const hash = createHash('sha512');
  await pipeline(
    createReadStream(src, { highWaterMark: 4 * 1024 * 1024 }),
    new Transform({
      transform(chunk: Buffer, _enc: string, cb: TransformCallback) {
        hash.update(chunk);
        cb(null, chunk);
      },
    }),
    createWriteStream(dest),
  );
  return hash.digest('base64');
}

// ── zip 流式构建（fflate Zip：逐 entry 压缩流输出，官方 exe store 直通不重压）──
/**
 * 输出侧背压：out.write 返回 false 时挂 drain 等待，输入分块（4MB）逐块 await 后再推——内存有界
 */
interface ZipEntry {
  name: string;
  level: 0 | 6;
  source: { kind: 'file'; path: string } | { kind: 'buffer'; data: Buffer };
}

export interface BuiltZip {
  sha512: string; // zip 整包（base64）
  size: number;
  files: ManifestFile[];
}

/**
 * 流式构建 zip 并实算整包/逐 entry sha512
 * @param outPath 输出 zip 路径
 * @param entries 条目（文件/缓冲；level 0 = store 直通）
 * @returns 整包 sha512 / size + 逐 entry 清单
 */
export async function buildZipStreamed(outPath: string, entries: ZipEntry[]): Promise<BuiltZip> {
  const out = createWriteStream(outPath);
  const zipHash = createHash('sha512');
  let zipSize = 0;
  let drainWait: Promise<void> | null = null;
  let rejectOut: ((e: Error) => void) | null = null;
  const outFailure = new Promise<never>((_resolve, reject) => {
    rejectOut = reject;
  });

  const zip = new Zip((err, chunk, final) => {
    if (err) {
      rejectOut?.(new Error(`zip 流错误：${err.message}`));
      return;
    }
    zipHash.update(chunk);
    zipSize += chunk.length;
    if (!out.write(chunk)) {
      drainWait = new Promise<void>((r) => {
        out.once('drain', () => {
          drainWait = null;
          r();
        });
      });
    }
    if (final) out.end();
  });

  const settled = new Promise<BuiltZip>((resolve) => {
    out.on('finish', () => resolve({ sha512: zipHash.digest('base64'), size: zipSize, files: [] }));
  });
  out.on('error', (e) => rejectOut?.(e));

  const files: ManifestFile[] = [];
  try {
    for (const entry of entries) {
      const deflator =
        entry.level === 0
          ? new ZipPassThrough(entry.name)
          : new ZipDeflate(entry.name, { level: 6 });
      zip.add(deflator);
      const fileHash = createHash('sha512');
      let fileSize = 0;
      if (entry.source.kind === 'buffer') {
        fileHash.update(entry.source.data);
        fileSize = entry.source.data.length;
        deflator.push(entry.source.data, true);
      } else {
        // 4MB 分块读文件 → hash + deflator；每块前等待输出 drain（背压，内存有界）
        for await (const chunk of createReadStream(entry.source.path, {
          highWaterMark: 4 * 1024 * 1024,
        })) {
          if (drainWait) await drainWait;
          const buf = chunk as Buffer;
          fileHash.update(buf);
          fileSize += buf.length;
          deflator.push(buf);
        }
        if (drainWait) await drainWait;
        deflator.push(new Uint8Array(0), true);
      }
      files.push({ name: entry.name, sha512: fileHash.digest('base64'), size: fileSize });
    }
    zip.end();
    // out.finish（zip 尾部写毕）与 out 失败（磁盘满/句柄错）先到者胜
    const built = await Promise.race([settled, outFailure]);
    return { ...built, files };
  } catch (err) {
    zip.terminate();
    out.destroy();
    throw err;
  }
}
