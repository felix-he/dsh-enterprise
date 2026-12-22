/**
 * @file 桌面企业包匿名下载路由
 * @desc 匿名 permalink 双形态：GET /downloads/desktop/current 恒定链接——302 至按版本固定链接
 *   （每次请求重解析 current，发布/回退后立即跟随）；GET /downloads/desktop/:version
 *   按版本固定链接——企业包 zip 流式响应（attachment 文件名 + content-length）。
 *   形态选择（302 而非直接流式）：流式与下载头统一由版本端点供给，浏览器下载管理器
 *   呈现真实版本文件名；恒定链接语义 = 永远可分享、永远指向 current。
 *   匿名不审计（分发决策）：无 DB 写、无遥测事件、无业务日志字段——不记录下载行为
 *   （Fastify 基础请求完成日志属基础设施，与既有匿名 feed 路由同口径）。
 * @author felix-he
 */
import { createReadStream } from 'node:fs';
import { statSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { and, eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { desktopPackages } from '../db/schema.js';
import { dataAbsPath, dataBaseName } from '../presets/bundle-store.js';
import { currentDesktopPackage } from '../updates/routes.js';

const PLATFORM = 'win-x64'; // 仅 win-x64（与登记/封装同口径）
// 严格 semver 形态白名单（与登记 VERSION_RE 同规则）：拒绝路径穿越/编码变体/非版本段
const VERSION_RE = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

/**
 * 按版本下载决策（纯函数）：已发布且已封装 → 可供下载；否则 404
 * （404 不区分未登记/未发布/未封装——匿名面不泄露登记细节）
 * @param input 登记行 status / enterprisePath
 * @returns 是否可供下载
 */
export function planVersionDownload(input: {
  status: string | null;
  enterprisePath: string | null;
}): boolean {
  return input.status === 'published' && input.enterprisePath != null;
}

/**
 * 匿名下载路由注册
 * @param app Fastify 实例
 */
export async function desktopDownloadRoutes(app: FastifyInstance): Promise<void> {
  // 恒定链接：跟随 current（current 切换后立即指向新企业包；无 current → 404）
  app.get('/downloads/desktop/current', async (_req, reply) => {
    const current = await currentDesktopPackage(PLATFORM);
    if (!current) return reply.code(404).send({ error: '当前无已发布的桌面安装包' });
    return reply.redirect(`/downloads/desktop/${encodeURIComponent(current.version)}`, 302);
  });

  // 按版本固定链接：不受 current 切换影响（旧 published 版本持续可下载 = 回退期分发保障）
  app.get<{ Params: { version: string } }>('/downloads/desktop/:version', async (req, reply) => {
    const { version } = req.params;
    // 版本段白名单先于一切查找：非法形态（含穿越尝试）一律 400，不触文件系统
    if (!VERSION_RE.test(version)) return reply.code(400).send({ error: '非法版本号' });
    const rows = await db
      .select({ status: desktopPackages.status, enterprisePath: desktopPackages.enterprisePath })
      .from(desktopPackages)
      .where(and(eq(desktopPackages.version, version), eq(desktopPackages.platform, PLATFORM)))
      .limit(1);
    const row = rows[0] ?? null;
    if (!row || !planVersionDownload(row))
      return reply.code(404).send({ error: '版本不存在或未发布' });
    const absPath = dataAbsPath(row.enterprisePath!);
    let size: number;
    try {
      size = statSync(absPath).size;
    } catch {
      return reply.code(404).send({ error: '版本不存在或未发布' }); // 产物缺失（理论不可达，发布前已校验封装）
    }
    reply.header('content-length', size); // 浏览器下载进度展示
    reply.header(
      'content-disposition',
      `attachment; filename="${dataBaseName(row.enterprisePath!)}"`,
    ); // 下载落盘名
    reply.type('application/zip');
    // 企业包数百 MB——流式响应，避免全量内存（Fastify 原生支持 Readable send）
    return reply.send(createReadStream(absPath));
  });
}
