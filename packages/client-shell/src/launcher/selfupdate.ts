/**
 * @file 启动器自举更新
 * @desc 启动最早阶段（GUI 前）匿名拉服务端轻量清单
 *   （GET /updates/launcher/win-x64/manifest.json，与 current 企业包同源——启动器版本清单端点契约）→
 *   版本失配 → 流式下载 + sha512/size 校验 → Windows rename-swap 自替换（运行中 exe 不可直接
 *   覆写：旧体先挪 .old 让位，新体就位）→ detached spawn 新版本以同 argv 接续原流程，
 *   当前进程由调用方退出。永不抛错：任何失败（网络/超时/坏清单/校验不过/换体失败）降级
 *   return false 沿用当前版本继续启动（自举失败降级不阻断）。
 *   .old 残留（换体后进程异常死亡等）由下次启动最先行 force 清理；运行中 .old 被占用
 *   （新旧进程交接窗口）导致清理失败亦降级不阻断，留待更晚一次启动清理。
 *   版本标识 = 构建期自烙 LAUNCHER_VERSION：dev/tsx 哨兵形态 isLauncherSealed=false
 *   直接跳过（dev 无 exe 自替换语义）。
 * @author felix-he
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { isLauncherSealed, LAUNCHER_VERSION } from './version.js';

// 依赖注入（沿用 FlowDeps/OrchestrateDeps 纪律）：网络与进程操作全部可注入，
// 单测桩替不触网/不碰真 exe/不真 spawn。
export interface SelfUpdateDeps {
  fetch?: typeof fetch;
  execPath?: string; // 默认 process.execPath（单测注入隔离）
  spawn?: typeof spawn; // 重启接续（单测桩替）
  tmpDir?: string; // 下载 .part 目录（默认 exe 同目录：Windows rename 不能跨卷，
  // 系统临时目录与安装位置可能异卷，跨卷会让 swap 第二步必然失败）
}

// 清单结构（server updates/routes.ts 启动器版本清单端点契约的客户端消费面）
interface LauncherManifest {
  launcherVersion: string;
  launcher: { sha512: string; size: number; url: string };
}

/**
 * 结构校验：类型不对 / launcher.url 非 '/' 开头绝对路径（服务端契约）→ null（降级）
 * @param data 清单 JSON 解析结果
 * @returns 校验通过的清单；结构不符返回 null
 */
function parseLauncherManifest(data: unknown): LauncherManifest | null {
  if (typeof data !== 'object' || data === null) return null;
  const m = data as { launcherVersion?: unknown; launcher?: unknown };
  if (typeof m.launcherVersion !== 'string' || m.launcherVersion === '') return null;
  if (typeof m.launcher !== 'object' || m.launcher === null) return null;
  const l = m.launcher as { sha512?: unknown; size?: unknown; url?: unknown };
  if (typeof l.sha512 !== 'string' || typeof l.size !== 'number' || typeof l.url !== 'string')
    return null;
  if (!l.url.startsWith('/')) return null;
  return {
    launcherVersion: m.launcherVersion,
    launcher: { sha512: l.sha512, size: l.size, url: l.url },
  };
}

/**
 * 返回 true = 已完成 rename-swap 并 spawn 新版本接续，调用方必须 process.exit(0)；
 * false = 无更新/不适用/失败降级（永不抛错——自举失败降级不阻断）
 * @param serverUrl 企业 server 地址
 * @param deps 注入式依赖（fetch/execPath/spawn/tmpDir 均可桩替）
 */
export async function maybeSelfUpdate(
  serverUrl: string,
  deps: SelfUpdateDeps = {},
): Promise<boolean> {
  try {
    if (!isLauncherSealed) return false; // dev/tsx 哨兵形态：无 exe 自替换语义
    const execPath = deps.execPath ?? process.execPath;
    const doFetch = deps.fetch ?? fetch;
    const doSpawn = deps.spawn ?? spawn;
    const base = serverUrl.replace(/\/+$/, '');

    // 清上次自举残留（swap 第一步成功后进程死亡的异常态）；force 容忍不存在
    rmSync(`${execPath}.old`, { force: true });

    // 拉清单：匿名 + 10s 超时；网络失败/!ok/坏 JSON/坏结构 → 降级
    let res: Response;
    try {
      res = await doFetch(`${base}/updates/launcher/win-x64/manifest.json`, {
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      return false;
    }
    if (!res.ok) return false;
    const manifest = parseLauncherManifest(await res.json().catch(() => null));
    if (!manifest) return false;
    if (manifest.launcherVersion === LAUNCHER_VERSION) return false; // 无更新

    // 下载（launcher.url 为以 '/' 开头的绝对路径）：流式落 .part + sha512/size 比对
    //（upgrade.ts 同款流式纪律：Readable + 哈希 Transform + 写流，内存有界）
    const dir = deps.tmpDir ?? dirname(execPath);
    const partPath = join(
      dir,
      `launcher-selfupdate-${manifest.launcherVersion.replace(/[^A-Za-z0-9._-]/g, '_')}.exe.part`,
    );
    rmSync(partPath, { force: true }); // 清上次中断残留

    let dl: Response;
    try {
      dl = await doFetch(`${base}${manifest.launcher.url}`);
    } catch {
      return false;
    }
    if (!dl.ok || !dl.body) return false;

    const hash = createHash('sha512');
    let received = 0;
    const track = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        hash.update(chunk);
        received += chunk.length;
        cb(null, chunk);
      },
    });
    try {
      await pipeline(
        Readable.fromWeb(dl.body as import('node:stream/web').ReadableStream),
        track,
        createWriteStream(partPath),
      );
    } catch {
      rmSync(partPath, { force: true });
      return false;
    }
    if (received !== manifest.launcher.size || hash.digest('base64') !== manifest.launcher.sha512) {
      rmSync(partPath, { force: true });
      return false;
    }

    // rename-swap（Windows 运行中 exe 不可覆写）：旧体挪 .old → 新体就位。
    // 第一步失败：原位未动，清 .part 降级；第二步失败：回滚 .old 恢复当前版本再降级。
    let swappedOut = false;
    try {
      renameSync(execPath, `${execPath}.old`);
      swappedOut = true;
      renameSync(partPath, execPath);
    } catch {
      if (swappedOut) {
        try {
          renameSync(`${execPath}.old`, execPath); // 回滚：当前版本回原位
        } catch {
          // 回滚亦失败（极端态，如杀软瞬时锁名）：当前进程仍在运行，仅降级返回；
          // .old 残留留待下次启动清理步处置
        }
      }
      rmSync(partPath, { force: true });
      return false;
    }

    // 重启接续：新版本以同 argv（去 argv[0]）detached 接续原流程；unref 不持有引用
    doSpawn(execPath, process.argv.slice(1), { detached: true, stdio: 'ignore' }).unref();
    return true;
  } catch {
    return false; // 兜底：任何异常（含换体第一步失败）降级不阻断
  }
}
