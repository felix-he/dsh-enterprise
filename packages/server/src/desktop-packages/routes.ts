/**
 * @file 桌面安装包管理路由
 * @desc 桌面安装包管理域（官方检测 / 自动纳入登记 / 手工上传 / 企业包封装 / 发布与 current 指针）路由层。
 *   官方版本检测 GET /api/admin/desktop-packages/official-latest（出站拉官方 feed，对比 current）；
 *   自动纳入下载 POST /api/admin/desktop-packages/official-include（异步后台任务：downloading → pending/failed）；
 *   全版本列表 GET /api/admin/desktop-packages（console 数据源，含封装状态观察面）；
 *   手工上传历史版本 POST /api/admin/desktop-packages/upload（multipart：version + exe，系统生成 ymlData）；
 *   企业包封装 POST /api/admin/desktop-packages/:version/repackage（手动重新封装：修订号 +1 + 产物替换）；
 *   一键登记适配装配包 POST /api/admin/desktop-packages/:version/register-adapted-artifact
 *   （解除发布 behind 拦截：先按镜像内插件编译再装配登记，desktopVersion = 目标桌面版本）；
 *   封装自动触发：official-include 校验成功后 / upload 登记后（登记 → 自动封装链路；见 package.ts autoPackageIfFresh）；
 *   发布 POST /api/admin/desktop-packages/:version/publish（两步模型第二步：behind 拦截 + current 指针换指）；
 *   回退 POST /api/admin/desktop-packages/:version/rollback（current 指回已发布版本，响应附知情提示）；
 *   手动清理 DELETE /api/admin/desktop-packages/:version（console 管理页清理功能：删登记行 + 落盘 exe/zip；current 行不可删）。
 *   状态机：downloading（自动下载专属中间态）→ pending → published；failed 可重试；上传直接 pending。
 *   纳入/发布/回退/清理决策与 current 指针切换见 decisions.ts；官方后台下载任务见 official-download.ts。
 * @author felix-he
 */
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Transform } from 'node:stream';
import type { TransformCallback } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { FastifyInstance } from 'fastify';
import { and, desc, eq } from 'drizzle-orm';
import { uuidv7 } from '@dsh-enterprise/shared';
import { db } from '../db/index.js';
import { desktopPackages } from '../db/schema.js';
import { requireAdmin } from '../auth/guard.js';
import { dataAbsPath, dataDir, dataRelPath } from '../presets/bundle-store.js';
import {
  generateAndRegisterArtifact,
  mapGenerateArtifactToHttp,
} from '../artifacts/generate-artifact.js';
import { cmpSemver, latestArtifactDesktopVersion } from '../updates/routes.js';
import { buildOfficialYmlData, fetchOfficialLatest, type OfficialLatest } from './feed.js';
import {
  autoPackageIfFresh,
  getPackagingState,
  packageEnterpriseDesktop,
  PackagingInProgressError,
  resolveBrandingServerUrl,
} from './package.js';
import {
  buildManualYmlData,
  planDeleteAction,
  planIncludeAction,
  planPublishAction,
  planRollbackAction,
  PLATFORM,
  ROLLBACK_NOTICE,
  switchCurrentPointer,
} from './decisions.js';
import { activeDownloads, runOfficialDownload } from './official-download.js';

// 再导出（纯决策层已拆至 decisions.ts）：测试/自检脚本等既有消费方经本模块引用，语义零变化
export {
  buildManualYmlData,
  nextArtifactVersion,
  planDeleteAction,
  planIncludeAction,
  planPublishAction,
  planRollbackAction,
} from './decisions.js';

// 上传接收上限：官方 exe 实测约 289MB，留余量 512MB；路由级覆盖全局 multipart 256MB 限制
const EXE_MAX_BYTES = 512 * 1024 * 1024;
const VERSION_RE = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/; // 宽松 semver（与 preset 版本号同规则）

/**
 * publisherName 继承：取最近一行登记的 ymlData.publisherName（跨 manual-upload / official-auto，历史惯例延续）
 * @returns 最近登记行的 publisherName，无则 null
 */
async function inheritPublisherName(): Promise<string | null> {
  const rows = await db
    .select({ ymlData: desktopPackages.ymlData })
    .from(desktopPackages)
    .orderBy(desc(desktopPackages.createdAt))
    .limit(1);
  const yml = rows[0]?.ymlData as Record<string, unknown> | undefined;
  return typeof yml?.publisherName === 'string' && yml.publisherName ? yml.publisherName : null;
}

/**
 * 桌面安装包管理域路由注册
 * @param app Fastify 实例
 */
export async function desktopPackageRoutes(app: FastifyInstance): Promise<void> {
  // ── 官方版本检测：官方最新版 + 与 current 对比（可纳入/已一致/落后）──
  // 出站失败（超时 10s/网络错/解析失败）→ 502 显式失败 JSON（不静默清空），客户端可重试
  app.get(
    '/api/admin/desktop-packages/official-latest',
    { preHandler: requireAdmin },
    async (_req, reply) => {
      let latest: OfficialLatest;
      try {
        latest = await fetchOfficialLatest();
      } catch (err) {
        return reply.code(502).send({
          error: '官方升级源拉取失败',
          detail: err instanceof Error ? err.message : String(err),
        });
      }
      const rows = await db
        .select({
          version: desktopPackages.version,
          source: desktopPackages.source,
          status: desktopPackages.status,
          exeSha512: desktopPackages.exeSha512,
          exeSize: desktopPackages.exeSize,
        })
        .from(desktopPackages)
        .where(and(eq(desktopPackages.platform, PLATFORM), eq(desktopPackages.isCurrent, true)))
        .limit(1);
      const current = rows[0] ?? null;
      // 无 current 登记即可纳入；落后 = current 超前于官方（如内测/手工上位版本）
      let comparison: 'can-include' | 'in-sync' | 'behind';
      if (!current) comparison = 'can-include';
      else {
        const c = cmpSemver(latest.version, current.version);
        comparison = c === 0 ? 'in-sync' : c > 0 ? 'can-include' : 'behind';
      }
      return {
        official: {
          version: latest.version,
          sha512: latest.sha512,
          size: latest.size,
          releaseDate: latest.releaseDate,
          fileName: latest.fileName,
        },
        current: current
          ? {
              version: current.version,
              source: current.source,
              status: current.status,
              sha512: current.exeSha512,
              size: current.exeSize,
            }
          : null,
        comparison,
        checkedAt: new Date().toISOString(),
      };
    },
  );

  // ── 自动纳入下载：异步后台任务，downloading 落库，完成流转 pending/failed（列表端点可观察）──
  // body.version 可选（默认检测到的最新版）；官方 feed 只暴露最新版 → 显式版本号须等于最新版
  app.post(
    '/api/admin/desktop-packages/official-include',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const body = (req.body ?? {}) as { version?: unknown };
      const requestedVersion = typeof body.version === 'string' ? body.version : null;

      let latest: OfficialLatest;
      try {
        latest = await fetchOfficialLatest();
      } catch (err) {
        return reply.code(502).send({
          error: '官方升级源拉取失败，无法纳入',
          detail: err instanceof Error ? err.message : String(err),
        });
      }
      const rows = await db
        .select({ status: desktopPackages.status })
        .from(desktopPackages)
        .where(
          and(eq(desktopPackages.version, latest.version), eq(desktopPackages.platform, PLATFORM)),
        )
        .limit(1);
      const plan = planIncludeAction({
        requestedVersion,
        latestVersion: latest.version,
        rowStatus: rows[0]?.status ?? null,
        inFlight: activeDownloads.has(`${PLATFORM}/${latest.version}`),
      });
      if (plan.kind === 'bad-version') {
        return reply.code(400).send({
          error: `官方升级源当前最新版为 ${plan.latestVersion}，自动纳入仅支持最新版（历史版本请使用手工上传）`,
        });
      }
      if (plan.kind === 'idempotent') {
        return reply
          .code(200)
          .send({ version: latest.version, status: plan.status, idempotent: true });
      }

      // 行先就位（downloading 态登记 expected 值），后台任务成功后以实测值定稿
      const taskKey = `${PLATFORM}/${plan.version}`;
      const relExe = dataRelPath('desktop-packages', PLATFORM, plan.version, latest.fileName);
      const values = {
        status: 'downloading' as const,
        source: 'official-auto' as const,
        exePath: relExe,
        exeSha512: latest.sha512,
        exeSize: latest.size ?? 0, // 官方 yml 未声明 size 时以 0 占位，成功后实测定稿
        ymlData: buildOfficialYmlData(latest, latest.sha512, latest.size),
        updatedAt: new Date(),
      };
      activeDownloads.set(taskKey, true);
      try {
        if (plan.mode === 'insert') {
          await db
            .insert(desktopPackages)
            .values({ id: uuidv7(), version: plan.version, platform: PLATFORM, ...values });
        } else {
          await db
            .update(desktopPackages)
            .set(values)
            .where(
              and(
                eq(desktopPackages.version, plan.version),
                eq(desktopPackages.platform, PLATFORM),
              ),
            );
        }
      } catch (err) {
        if ((err as { code?: string }).code === '23505') {
          // 并发纳入撞唯一索引 → 胜者持有在途任务，幂等返回且不误删其 key
          const again = await db
            .select({ status: desktopPackages.status })
            .from(desktopPackages)
            .where(
              and(
                eq(desktopPackages.version, plan.version),
                eq(desktopPackages.platform, PLATFORM),
              ),
            )
            .limit(1);
          if (again[0]) {
            return reply
              .code(200)
              .send({ version: plan.version, status: again[0].status, idempotent: true });
          }
        }
        activeDownloads.delete(taskKey);
        throw err;
      }
      void runOfficialDownload(plan.version, latest, taskKey, app); // 后台执行，不阻塞响应
      return reply.code(202).send({ version: plan.version, status: 'downloading' });
    },
  );

  // ── 全版本列表（console 桌面安装包页数据源：状态/来源/current/时间/sha512/size + 封装状态观察面）──
  app.get('/api/admin/desktop-packages', { preHandler: requireAdmin }, async () => {
    const rows = await db
      .select({
        id: desktopPackages.id,
        version: desktopPackages.version,
        platform: desktopPackages.platform,
        source: desktopPackages.source,
        status: desktopPackages.status,
        isCurrent: desktopPackages.isCurrent,
        exePath: desktopPackages.exePath,
        exeSha512: desktopPackages.exeSha512,
        exeSize: desktopPackages.exeSize,
        ymlData: desktopPackages.ymlData,
        revision: desktopPackages.revision,
        enterprisePath: desktopPackages.enterprisePath,
        enterpriseSha512: desktopPackages.enterpriseSha512,
        enterpriseSize: desktopPackages.enterpriseSize,
        createdAt: desktopPackages.createdAt,
        updatedAt: desktopPackages.updatedAt,
      })
      .from(desktopPackages)
      .orderBy(desc(desktopPackages.createdAt));
    // 服务端权威地址（console 恒定链接拼接用）：与企业包烙印 serverUrl 同源纪律——
    // 分发链接必须指向部署环境本身，不能取浏览器访问入口（开发服/代理入口拼出的链接对终端用户无效）
    let serverUrl: string | null;
    try {
      serverUrl = resolveBrandingServerUrl().replace(/\/+$/, '');
    } catch {
      serverUrl = null; // 未配置 ENTERPRISE_SERVER_URL → console 回退浏览器 origin
    }
    return {
      packages: rows.map((r) => ({
        ...r,
        // 封装观察面：进行中 / 最近失败原因（单实例内存态，未触发过封装 = null）
        packaging: getPackagingState(r.platform, r.version),
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      })),
      latestArtifactDesktopVersion: await latestArtifactDesktopVersion(),
      serverUrl,
    };
  });

  // ── 手工上传历史版本：multipart（version + exe），系统实算 sha512 生成 ymlData，登记 pending ──
  // 版本号已登记 → 409（已登记数据不受影响）；上传直接 pending（downloading 是自动下载专属中间态）
  app.post(
    '/api/admin/desktop-packages/upload',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const parts = req.parts({ limits: { fileSize: EXE_MAX_BYTES } }); // 路由级覆盖全局 256MB 限制
      let version = '';
      let fileSeen = false;
      let sha512 = '';
      let size = 0;
      let finalized = false;
      // version 字段可能晚于文件到达 → 先暂存 desktop-packages 域目录（同卷保证 rename 原子定稿）
      await mkdir(join(dataDir(), 'desktop-packages'), { recursive: true });
      const tmpAbs = join(dataDir(), 'desktop-packages', `.upload-${uuidv7()}.part`);
      try {
        try {
          for await (const part of parts) {
            if (part.type === 'file') {
              if (part.fieldname !== 'exe')
                return reply.code(400).send({ error: 'unexpected file field' });
              if (!/\.exe$/i.test(part.filename ?? ''))
                return reply.code(400).send({ error: '仅接受 .exe 文件' });
              fileSeen = true;
              const hash = createHash('sha512');
              let n = 0;
              await pipeline(
                part.file,
                new Transform({
                  transform(chunk: Buffer, _enc: string, cb: TransformCallback) {
                    hash.update(chunk);
                    n += chunk.length;
                    cb(null, chunk);
                  },
                }),
                createWriteStream(tmpAbs),
              );
              sha512 = hash.digest('base64');
              size = n;
            } else if (part.fieldname === 'version') {
              version = String(part.value).trim();
            }
          }
        } catch (err) {
          if ((err as { statusCode?: number }).statusCode === 413) {
            return reply
              .code(413)
              .send({ error: 'exe 文件超出大小上限', limitBytes: EXE_MAX_BYTES });
          }
          throw err;
        }

        if (!version || !VERSION_RE.test(version))
          return reply.code(400).send({ error: 'version 必填（semver）' });
        if (!fileSeen) return reply.code(400).send({ error: '缺少 exe 文件' });
        if (size === 0) return reply.code(400).send({ error: 'exe 文件为空' });

        // 版本号冲突：与自动下载共用 (version, platform) 唯一空间
        const existing = await db
          .select({ id: desktopPackages.id })
          .from(desktopPackages)
          .where(and(eq(desktopPackages.version, version), eq(desktopPackages.platform, PLATFORM)))
          .limit(1);
        if (existing[0]) return reply.code(409).send({ error: '该版本号已登记' });

        // 定稿落盘：官方命名约定（与存量/官方包文件名对齐）
        // 先插行后 rename：并发同版本上传时败者走 409，不触碰胜者文件（幂等三查）
        const fileName = `deepseek-harness-${version}-${PLATFORM}.exe`;
        const relExe = dataRelPath('desktop-packages', PLATFORM, version, fileName);
        const destAbs = dataAbsPath(relExe);
        await mkdir(dirname(destAbs), { recursive: true });
        const rowId = uuidv7();
        const ymlData = buildManualYmlData({
          version,
          fileName,
          sha512,
          size,
          releaseDate: new Date().toISOString(),
          publisherName: await inheritPublisherName(),
        });
        try {
          await db.insert(desktopPackages).values({
            id: rowId,
            version,
            platform: PLATFORM,
            source: 'manual-upload',
            status: 'pending',
            exePath: relExe,
            exeSha512: sha512,
            exeSize: size,
            ymlData,
          });
        } catch (err) {
          if ((err as { code?: string }).code === '23505') {
            return reply.code(409).send({ error: '该版本号已登记' }); // 并发上传撞唯一索引
          }
          throw err;
        }
        try {
          await rm(destAbs, { force: true }); // Windows rename 不覆盖：清孤儿终名残留（正常态此路径无行不可能有）
          await rename(tmpAbs, destAbs);
        } catch (err) {
          await db.delete(desktopPackages).where(eq(desktopPackages.id, rowId)); // 无半登记：rename 失败回滚行
          throw err;
        }
        finalized = true;
        // 手工上传 → 自动封装：登记成功后自动封装（异步，不阻塞上传响应；失败可从列表端点观察 + 手动重试）
        void autoPackageIfFresh(PLATFORM, version, app.log);
        return { version, status: 'pending', sha512, size };
      } finally {
        if (!finalized) await rm(tmpAbs, { force: true }).catch(() => undefined); // 半成品清理
      }
    },
  );

  // ── 手动重新封装（企业包封装）：修订号 +1 + 产物替换（旧 zip 删除）──
  // 同步执行（封装约十数秒：构建缓存命中时主要是 zip 压缩耗时），响应即封装结果；
  // ENTERPRISE_SERVER_URL 未配置 → 400 显式指引（每部署环境一包）；在途封装 → 409
  app.post<{ Params: { version: string } }>(
    '/api/admin/desktop-packages/:version/repackage',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const { version } = req.params;
      const rows = await db
        .select({ revision: desktopPackages.revision })
        .from(desktopPackages)
        .where(and(eq(desktopPackages.version, version), eq(desktopPackages.platform, PLATFORM)))
        .limit(1);
      if (!rows[0]) return reply.code(404).send({ error: '该版本未登记' });
      try {
        resolveBrandingServerUrl(); // 烙包值前置校验：未配置显式报错指引（400），而非封装半途失败
      } catch (err) {
        return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
      }
      try {
        const outcome = await packageEnterpriseDesktop(PLATFORM, version);
        return {
          version,
          revision: outcome.revision,
          path: outcome.path,
          sha512: outcome.sha512,
          size: outcome.size,
          manifest: outcome.manifest,
          brandingSnapshot: outcome.brandingSnapshot,
        };
      } catch (err) {
        if (err instanceof PackagingInProgressError)
          return reply.code(409).send({ error: err.message });
        throw err; // 其余（exe 缺失等）走全局错误处理 500，观察面 lastError 已记录
      }
    },
  );

  // ── 一键登记适配装配包（解除发布 behind 拦截）：先客户端构建再装配登记，desktopVersion = 路径版本 ──
  app.post<{ Params: { version: string } }>(
    '/api/admin/desktop-packages/:version/register-adapted-artifact',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const { version } = req.params;
      if (!VERSION_RE.test(version)) {
        return reply.code(400).send({ error: 'version 必须为 semver' });
      }
      const result = await generateAndRegisterArtifact(version);
      const mapped = mapGenerateArtifactToHttp(result);
      return reply.code(mapped.status).send(mapped.body);
    },
  );

  // ── 发布为 current（两步模型第二步）：behind 前置拦截 → current 指针换指 → permalink/feed 同步指向 ──
  // 边界语义：未登记 404；已登记未封装 409（permalink 指向企业包产物）；包版本超出最新 registered
  // 发行物 desktopVersion 409（behind 拦截，指引先登记适配发行物）；无 registered 发行物/清单不可读放行
  app.post<{ Params: { version: string } }>(
    '/api/admin/desktop-packages/:version/publish',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const { version } = req.params;
      const rows = await db
        .select({ status: desktopPackages.status, enterprisePath: desktopPackages.enterprisePath })
        .from(desktopPackages)
        .where(and(eq(desktopPackages.version, version), eq(desktopPackages.platform, PLATFORM)))
        .limit(1);
      const row = rows[0] ?? null;
      const plan = planPublishAction({
        registered: row !== null,
        packaged: row?.enterprisePath != null,
        version,
        artifactDesktopVersion: await latestArtifactDesktopVersion(),
      });
      if (plan.kind === 'not-registered') return reply.code(404).send({ error: '该版本未登记' });
      if (plan.kind === 'unpackaged') {
        return reply.code(409).send({
          error: '该版本尚未封装企业包，无法发布（permalink 指向企业包产物，请先完成封装）',
          reason: 'unpackaged' as const,
        });
      }
      if (plan.kind === 'behind') {
        return reply.code(409).send({
          error:
            `发布被拒绝（版本适配拦截）：包版本 ${version} 超出最新已登记装配包适配的桌面版本 ${plan.artifactDesktopVersion}，` +
            `尚无适配该桌面版本的装配包。请先登记适配桌面版本不低于 ${version} 的装配包，再发布本包。`,
          reason: 'behind' as const,
          artifactDesktopVersion: plan.artifactDesktopVersion,
        });
      }
      await switchCurrentPointer(version);
      return {
        version,
        status: 'published' as const,
        isCurrent: true,
        permalink: {
          current: '/downloads/desktop/current',
          version: `/downloads/desktop/${version}`,
        },
      };
    },
  );

  // ── 回退：current 指回任一已登记 published 版本（响应附知情提示，console 呈现用）──
  // 边界语义：未登记 404；非 published（pending/failed/downloading）409（回退不是发布，走发布通道）；
  // 已封装校验沿用（permalink 指向企业包产物）；指回当前版本幂等放行
  app.post<{ Params: { version: string } }>(
    '/api/admin/desktop-packages/:version/rollback',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const { version } = req.params;
      const rows = await db
        .select({ status: desktopPackages.status, enterprisePath: desktopPackages.enterprisePath })
        .from(desktopPackages)
        .where(and(eq(desktopPackages.version, version), eq(desktopPackages.platform, PLATFORM)))
        .limit(1);
      const row = rows[0] ?? null;
      const plan = planRollbackAction({
        registered: row !== null,
        status: row?.status ?? null,
        packaged: row?.enterprisePath != null,
      });
      if (plan.kind === 'not-registered') return reply.code(404).send({ error: '该版本未登记' });
      if (plan.kind === 'not-published') {
        return reply
          .code(409)
          .send({ error: `仅可回退至已发布版本（该版本当前状态：${plan.status}）` });
      }
      if (plan.kind === 'unpackaged') {
        return reply
          .code(409)
          .send({ error: '该版本无企业包产物（permalink 指向企业包产物），无法回退' });
      }
      await switchCurrentPointer(version);
      return { version, status: 'published' as const, isCurrent: true, notice: ROLLBACK_NOTICE };
    },
  );

  // ── 手动清理：删除登记行 + 落盘产物（版本目录整删：exe / 企业包 zip / 中断残留同归一处）──
  // current 行不可删（feed 与恒定 permalink 即刻失去指向——先回退再删）；行不存在 404（重复删除语义）；
  // 落盘清理失败不回滚 DB（行已删 = feed/permalink 该版本即刻 404，孤儿文件无害），warning 提示手动清理
  app.delete<{ Params: { version: string } }>(
    '/api/admin/desktop-packages/:version',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const { version } = req.params;
      const rows = await db
        .select({ isCurrent: desktopPackages.isCurrent })
        .from(desktopPackages)
        .where(and(eq(desktopPackages.version, version), eq(desktopPackages.platform, PLATFORM)))
        .limit(1);
      const plan = planDeleteAction({
        registered: rows.length > 0,
        isCurrent: rows[0]?.isCurrent ?? false,
      });
      if (plan.kind === 'not-registered') return reply.code(404).send({ error: '该版本未登记' });
      if (plan.kind === 'current') {
        return reply.code(409).send({
          error: '当前下发版本（current）不可删除：请先回退 current 至其他版本，再删除该版本',
        });
      }
      await db
        .delete(desktopPackages)
        .where(and(eq(desktopPackages.version, version), eq(desktopPackages.platform, PLATFORM)));
      let warning: string | undefined;
      try {
        await rm(join(dataDir(), 'desktop-packages', PLATFORM, version), {
          recursive: true,
          force: true,
        });
      } catch (err) {
        warning =
          `登记已删除，但落盘文件清理失败（${err instanceof Error ? err.message : String(err)}），` +
          `请手动清理 DATA_DIR/desktop-packages/${PLATFORM}/${version}`;
      }
      return { version, deleted: true, ...(warning ? { warning } : {}) };
    },
  );
}
