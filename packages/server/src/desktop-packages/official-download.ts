/**
 * @file 官方桌面安装包后台下载
 * @desc 自动纳入的后台下载任务：流式落 .part → 实算 sha512 与官方 feed 比对 → 一致原子定稿并登记
 *   pending；不一致/中断 → status=failed + 清理半成品（无半登记残留）。失败已落库，仅记日志不外抛。
 *   含在途下载登记表（server 单实例内存态，不引入任务队列框架）。
 * @author felix-he
 */
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import type { TransformCallback } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { FastifyInstance } from 'fastify';
import { and, eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { desktopPackages } from '../db/schema.js';
import { dataDir, dataRelPath } from '../presets/bundle-store.js';
import { buildOfficialYmlData, type OfficialLatest } from './feed.js';
import { autoPackageIfFresh } from './package.js';
import { PLATFORM } from './decisions.js';

/** 在途下载登记（server 单实例，内存 Map 即可，不引入任务队列框架；key = platform/version） */
export const activeDownloads = new Map<string, true>();

/**
 * 后台下载任务：流式落 .part → 实算 sha512 与官方 feed 比对 → 一致原子定稿并登记 pending；
 * 不一致/中断 → status=failed + 清理半成品（无半登记残留）。失败已落库，仅记日志不外抛
 * @param version 目标版本
 * @param latest 官方最新版事实（下载地址、期望 sha512、落盘名）
 * @param taskKey 在途任务键（platform/version），收尾时从登记表移除
 * @param app Fastify 实例（日志通道）
 */
export async function runOfficialDownload(
  version: string,
  latest: OfficialLatest,
  taskKey: string,
  app: FastifyInstance,
): Promise<void> {
  const dirAbs = join(dataDir(), 'desktop-packages', PLATFORM, version);
  const partAbs = join(dirAbs, `${latest.fileName}.part`);
  const finalAbs = join(dirAbs, latest.fileName);
  const relExe = dataRelPath('desktop-packages', PLATFORM, version, latest.fileName);
  const fail = async (): Promise<void> => {
    await rm(partAbs, { force: true }).catch(() => undefined); // 半成品清理
    // 空版本目录随手清理（非空时忽略——可能存在此前成功定稿的 exe）
    await rm(dirAbs, { force: true }).catch(() => undefined);
    try {
      await db
        .update(desktopPackages)
        .set({ status: 'failed', updatedAt: new Date() })
        .where(and(eq(desktopPackages.version, version), eq(desktopPackages.platform, PLATFORM)));
    } catch (err) {
      app.log.warn({ err, version }, 'desktop-packages 失败态落库异常');
    }
  };
  try {
    await mkdir(dirAbs, { recursive: true });
    await rm(partAbs, { force: true }); // 清理上次中断残留
    const res = await fetch(latest.downloadUrl, { redirect: 'follow' });
    if (!res.ok || !res.body) throw new Error(`官方下载响应异常：HTTP ${res.status}`);
    const hash = createHash('sha512');
    let size = 0;
    await pipeline(
      Readable.fromWeb(res.body as import('node:stream/web').ReadableStream),
      new Transform({
        transform(chunk: Buffer, _enc: string, cb: TransformCallback) {
          hash.update(chunk);
          size += chunk.length;
          cb(null, chunk);
        },
      }),
      createWriteStream(partAbs),
    );
    const actual = hash.digest('base64');
    if (actual !== latest.sha512) {
      throw new Error(`sha512 校验失败：实算 ${actual} ≠ 官方升级源 ${latest.sha512}`);
    }
    await rm(finalAbs, { force: true }); // Windows rename 不覆盖：清旧终名残留
    await rename(partAbs, finalAbs); // 校验一致 → 原子定稿
    await db
      .update(desktopPackages)
      .set({
        status: 'pending',
        exePath: relExe,
        exeSha512: actual,
        exeSize: size,
        ymlData: buildOfficialYmlData(latest, actual, size),
        updatedAt: new Date(),
      })
      .where(and(eq(desktopPackages.version, version), eq(desktopPackages.platform, PLATFORM)));
    app.log.info({ version, size }, 'desktop-packages 官方纳入下载完成');
    // 自动纳入 → 自动封装：登记成功后自动封装（异步，不阻塞下载收尾；失败可从列表端点观察 + 手动重试）
    void autoPackageIfFresh(PLATFORM, version, app.log);
  } catch (err) {
    app.log.error({ err, version }, 'desktop-packages 官方纳入下载失败');
    await fail();
  } finally {
    activeDownloads.delete(taskKey);
  }
}
