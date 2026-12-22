/**
 * @file 桌面升级 feed 与启动器自举路由
 * @desc feed 收编（登记驱动）：GET /updates/feeds/win-x64/:file 匿名——从 desktop_packages
 *   current 行驱动（stable.yml 由登记 ymlData 渲染、exe 从登记存储流式响应）；
 *   DATA_DIR/updates/win-x64/ 仅供存量导入（import-desktop-stock.ts），非运行态数据源。
 *   匿名 GET——electron-updater 不携带企业凭据，官方安装包本就公开可下载。
 *   feed-status（admin）：current 行版本 ↔ 最新 registered 发行物 desktopVersion 双向三态
 *   （升级源收编发版纪律的技术化）；发布 behind 拦截复用同一发行物适配校验。
 *   启动器自举更新通道：GET /updates/launcher/win-x64/{manifest.json,launcher.exe}
 *   匿名轻量清单 + sidecar exe 流式下发，与 current 企业包同源（清单取自 current 行 enterpriseManifest）。
 * @author felix-he
 */
import { createReadStream, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { and, desc, eq } from 'drizzle-orm';
import { cmpSemver, isDesktopFeedManifest } from '@dsh-enterprise/shared';
import { db } from '../db/index.js';
import { artifacts, desktopPackages } from '../db/schema.js';
import { requireAdmin } from '../auth/guard.js';
import { dataAbsPath, dataBaseName, dataDir } from '../presets/bundle-store.js';
import { renderFeedYml } from '../desktop-packages/feed.js';
import { findLauncherManifestEntry, launcherSidecarRelPath } from '../desktop-packages/package.js';

const FEED_PLATFORM = 'win-x64';

export type FeedDriftState = 'ok' | 'ahead' | 'behind' | 'unknown';

// 再导出（cmpSemver 已提炼至 shared）：desktop-packages 域等既有消费方经本模块引用，语义零变化
export { cmpSemver };

/**
 * current 行（feed / permalink 恒定链接 / 启动器自举清单的共同驱动源；无 current → null）。
 * 查询无缓存——current 切换（发布/回退）后 yml/exe/恒定链接/启动器清单立即跟随，无半态
 * （revision/enterpriseManifest 供启动器清单端点：封装不完整 = 无可自举更新内容 → 调用方按 404）
 * @param platform 平台键（缺省 win-x64）
 * @returns current 行投影；无则 null
 */
export async function currentDesktopPackage(platform: string = FEED_PLATFORM): Promise<{
  version: string;
  ymlData: unknown;
  exePath: string;
  revision: number | null;
  enterpriseManifest: unknown;
} | null> {
  const rows = await db
    .select({
      version: desktopPackages.version,
      ymlData: desktopPackages.ymlData,
      exePath: desktopPackages.exePath,
      revision: desktopPackages.revision,
      enterpriseManifest: desktopPackages.enterpriseManifest,
    })
    .from(desktopPackages)
    .where(and(eq(desktopPackages.platform, platform), eq(desktopPackages.isCurrent, true)))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * 最新 registered 发行物的 desktopVersion（bundlePath → 发行物目录 build-manifest.json）。
 * feedDrift（漂移三态）与发布 behind 拦截共用（版本级发布粒度与 feed 漂移三态告警的校验语义）；
 * 无发行物/清单缺失/坏格式 → null（无从判定，不拒绝）
 * @returns 桌面版本；无法判定返回 null
 */
export async function latestArtifactDesktopVersion(): Promise<string | null> {
  const rows = await db
    .select({ bundlePath: artifacts.bundlePath })
    .from(artifacts)
    .where(eq(artifacts.status, 'registered'))
    .orderBy(desc(artifacts.createdAt))
    .limit(1);
  const latest = rows[0];
  if (!latest) return null;
  try {
    // bundlePath = artifacts/<artifactId>/<version>.tar → 发行物目录 artifacts/<artifactId>/<version>/
    const bm = JSON.parse(
      readFileSync(
        join(dataDir(), latest.bundlePath.replace(/\.tar$/, ''), 'build-manifest.json'),
        'utf8',
      ),
    ) as { desktopVersion?: string | null };
    return bm.desktopVersion ?? null;
  } catch {
    return null;
  }
}

/**
 * 双向三态：ok 一致 / ahead feed 先行（合法发版窗口，warn）/ behind 危险序（发行物先行：
 * 新 sync 用户 anchor=新版、local=旧版 → start 阻断且收不到推送 → 卡死，error）；
 * feedVersion 数据源 = current 行（feed 登记驱动）
 * @returns 三态与两侧版本
 */
async function feedDrift(): Promise<{
  available: boolean;
  feedVersion: string | null;
  artifactDesktopVersion: string | null;
  state: FeedDriftState;
}> {
  const current = await currentDesktopPackage();
  const feedVersion = current?.version ?? null;
  if (!feedVersion) {
    return { available: false, feedVersion: null, artifactDesktopVersion: null, state: 'unknown' };
  }
  const artifactDesktopVersion = await latestArtifactDesktopVersion();
  if (!artifactDesktopVersion) {
    return { available: true, feedVersion, artifactDesktopVersion: null, state: 'unknown' };
  }
  const c = cmpSemver(feedVersion, artifactDesktopVersion);
  const state: FeedDriftState = c === 0 ? 'ok' : c > 0 ? 'ahead' : 'behind';
  return { available: true, feedVersion, artifactDesktopVersion, state };
}

/**
 * 升级 feed 与启动器自举路由注册
 * @param app Fastify 实例
 */
export async function updateFeedRoutes(app: FastifyInstance): Promise<void> {
  app.get('/updates/feeds/win-x64/:file', async (req, reply) => {
    const { file } = req.params as { file: string };
    // 防路径穿越：安全文件名（与 artifactId 同规则），首字符禁 '.'（原静态目录语义不动）
    if (!/^[0-9A-Za-z][0-9A-Za-z._-]{0,255}$/.test(file)) {
      return reply.code(400).send({ error: '非法文件名' });
    }
    // 登记驱动：无 current 行 → 404（与原「feed 目录不存在」行为等价；electron-updater 视为无更新）
    const current = await currentDesktopPackage();
    if (!current) return reply.code(404).send({ error: '文件不存在' });

    if (isDesktopFeedManifest(file)) {
      // 夜查：升级器拉取清单时记漂移日志（不拒绝——ahead 是合法发版窗口；
      // feedVersion 取 current 行版本，artifact 侧校验语义与 feed-status 一致）
      const artifactDesktopVersion = await latestArtifactDesktopVersion();
      if (artifactDesktopVersion != null) {
        const c = cmpSemver(current.version, artifactDesktopVersion);
        if (c > 0) {
          req.log.warn(
            { feedVersion: current.version, desktopVersion: artifactDesktopVersion },
            'feed 版本超前于发行物（发版窗口期，属"feed 先行"合法中间态）',
          );
        } else if (c < 0) {
          req.log.error(
            { feedVersion: current.version, desktopVersion: artifactDesktopVersion },
            'feed 版本落后于最新发行物（危险序：新 sync 用户 anchor=新版 local=旧版，start 阻断且收不到更新推送）',
          );
        }
      }
      // 登记数据渲染 yml（files[].url 相对文件名、sha512/size/channel 等原结构；缩进 2、LF）
      const text = renderFeedYml(current.ymlData as Record<string, unknown>);
      reply.header('content-length', Buffer.byteLength(text, 'utf8')); // 升级器进度展示（原文件语义 = 字节长度）
      reply.type('text/yaml');
      return reply.send(text);
    }

    // exe：仅命中 current 行登记 exe 的落盘文件名（basename 精确匹配）。
    // 登记目录内其余产物（企业包 zip 等）不经 feed 通道；blockmap 不托管 → 升级器全量下载回退（升级源收编的既有边界）
    if (file !== dataBaseName(current.exePath))
      return reply.code(404).send({ error: '文件不存在' });
    const absPath = dataAbsPath(current.exePath);
    let size: number;
    try {
      size = statSync(absPath).size;
    } catch {
      return reply.code(404).send({ error: '文件不存在' });
    }
    reply.header('content-length', size); // 升级器进度展示
    reply.type('application/octet-stream');
    // exe 数百 MB——流式响应，避免 readFileSync 全量内存（Fastify 原生支持 Readable send）
    return reply.send(createReadStream(absPath));
  });

  // ── 启动器自举更新通道（服务端轻量版本清单端点）：与 current 企业包同源的轻量版本清单 + sidecar exe 下发 ──
  // 匿名（自举检测发生在启动器登录前，无凭据）+ 不审计（与 permalink/feed 同纪律：不记录下载行为）。
  // 两端点均为固定字面路径（无 :file/:version 等请求参数段）——请求 URL 不参与任何路径拼装，
  // 路径穿越在结构上不可达；下发源仅从 current 行登记字段派生（launcherSidecarRelPath）。
  app.get('/updates/launcher/win-x64/manifest.json', async (_req, reply) => {
    // 无 current / 封装不完整（revision 为 null 或清单缺启动器条目）→ 404：无可自举更新内容
    const current = await currentDesktopPackage();
    if (!current || current.revision == null) return reply.code(404).send({ error: '文件不存在' });
    const entry = findLauncherManifestEntry(current.enterpriseManifest);
    if (!entry) return reply.code(404).send({ error: '文件不存在' });
    // launcherVersion 形态 = <桌面版本>-r<修订号>（与启动器构建期自烙版本标识对齐）
    const body = JSON.stringify({
      desktopVersion: current.version,
      revision: current.revision,
      launcherVersion: `${current.version}-r${current.revision}`,
      launcher: {
        sha512: entry.sha512,
        size: entry.size,
        url: '/updates/launcher/win-x64/launcher.exe',
      },
    });
    reply.header('content-length', Buffer.byteLength(body, 'utf8'));
    reply.type('application/json');
    return reply.send(body);
  });

  // sidecar exe：current 行派生路径流式响应（zip 内 launcher entry 同字节，封装时旁路落盘）
  app.get('/updates/launcher/win-x64/launcher.exe', async (_req, reply) => {
    const current = await currentDesktopPackage();
    if (!current || current.revision == null) return reply.code(404).send({ error: '文件不存在' });
    const absPath = dataAbsPath(
      launcherSidecarRelPath(FEED_PLATFORM, current.version, current.revision),
    );
    let size: number;
    try {
      size = statSync(absPath).size;
    } catch {
      return reply.code(404).send({ error: '文件不存在' }); // sidecar 缺失（防御态：发布前封装已断言在位）
    }
    reply.header('content-length', size); // 启动器下载进度展示
    reply.type('application/octet-stream');
    // exe 数十 MB——流式响应（与 feed exe 同款纪律，避免全量内存）
    return reply.send(createReadStream(absPath));
  });

  // feed 漂移状态（console 发行物页三态展示：ok / ahead 黄 / behind 红）；响应结构沿用（console 既有页在用）
  app.get('/api/admin/feed-status', { preHandler: requireAdmin }, async () => feedDrift());
}
