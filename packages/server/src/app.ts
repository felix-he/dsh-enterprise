/**
 * @file 服务端应用装配
 * @desc 构建 Fastify 应用：multipart 接收层（文件大小上限取 KB 上传包通道）、/health DB 探活、
 *   全部业务路由注册、console 静态托管（同源免 CORS）、KB 索引装载（失败仅 warn 不阻塞启动）。
 *   verify 与全新 clone 复用 buildApp 时须可正常启动（console dist 缺失跳过注册 + warn）。
 * @author felix-he
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { db } from './db/index.js';
import { authRoutes } from './auth/routes.js';
import { presetRoutes } from './presets/routes.js';
import { settingsRoutes } from './settings/routes.js';
import { adminArtifactRoutes } from './artifacts/admin-routes.js';
import { artifactRoutes } from './artifacts/routes.js';
import { updateFeedRoutes } from './updates/routes.js';
import { copyRoutes } from './copies/routes.js';
import { telemetryRoutes } from './telemetry/routes.js';
import { kbRoutes } from './kb/routes.js';
import { kbSubmissionRoutes } from './kb/submission-routes.js';
import { kbAdminRoutes } from './kb/admin-routes.js';
import { kbAdminArticleRoutes } from './kb/admin-article-routes.js';
import { kbAdminSubmissionRoutes } from './kb/admin-submission-routes.js';
import { kbAdminReadRoutes } from './kb/admin-read-routes.js';
import { desktopPackageRoutes } from './desktop-packages/routes.js';
import { desktopDownloadRoutes } from './desktop-packages/downloads.js';
import { extensionRoutes } from './extensions/routes.js';
import { providerCatalogRoutes } from './provider-catalog/routes.js';
import { modelProfileRoutes } from './model-profile/routes.js';
import { cloudHomeAdminRoutes } from './cloud-homes/routes.js';
import { cloudHomeInternalRoutes } from './cloud-homes/internal-routes.js';
import { cloudHomeUserRoutes } from './cloud-homes/user-routes.js';
import { ensureIndexesLoaded } from './kb/service.js';
import { httpBodyLimitBytes, packageMaxBytes } from './kb/store.js';

/**
 * 构建 Fastify 应用实例
 * @returns 装配完成的 Fastify 实例（未 listen）
 */
export async function buildApp() {
  const app = Fastify({
    logger: true,
    bodyLimit: httpBodyLimitBytes(),
  }).withTypeProvider<TypeBoxTypeProvider>();

  // 接收层文件大小上限（KB 上传包通道；preset bundle 包体远小于上限，无实际影响）
  await app.register(multipart, { limits: { fileSize: packageMaxBytes() } });

  app.get('/health', async () => {
    await db.execute('SELECT 1');
    return { status: 'ok' };
  });

  await app.register(authRoutes);
  await app.register(presetRoutes);
  await app.register(settingsRoutes);
  await app.register(artifactRoutes);
  await app.register(adminArtifactRoutes);
  await app.register(updateFeedRoutes);
  await app.register(copyRoutes);
  await app.register(telemetryRoutes);
  await app.register(kbRoutes);
  await app.register(kbSubmissionRoutes);
  await app.register(kbAdminRoutes);
  await app.register(kbAdminArticleRoutes);
  await app.register(kbAdminSubmissionRoutes);
  await app.register(kbAdminReadRoutes);
  await app.register(desktopPackageRoutes);
  await app.register(desktopDownloadRoutes); // 匿名 permalink（匿名下载通道）：恒定 + 按版本双形态
  // 插件市场登记/目录/下载（提交凭据 extension:submit，消费匿名）
  await app.register(extensionRoutes);
  await app.register(providerCatalogRoutes);
  await app.register(modelProfileRoutes);
  await app.register(cloudHomeAdminRoutes);
  await app.register(cloudHomeUserRoutes);
  await app.register(cloudHomeInternalRoutes);

  // console 静态托管（同源免 CORS）：dist 存在才注册——未 build 环境（verify、全新 clone）
  // 跳过注册 + warn，`/` 302 仅在注册成功时挂，保证 server 可启动
  const consoleDist = fileURLToPath(new URL('../../console-next/dist', import.meta.url));
  if (existsSync(consoleDist)) {
    await app.register(fastifyStatic, { root: consoleDist, prefix: '/console/' });
    app.get('/', async (_req, reply) => reply.redirect('/console/', 302));
  } else {
    app.log.warn(
      `console 产物目录不存在，跳过静态托管（构建：pnpm --filter @dsh-enterprise/console-next build）：${consoleDist}`,
    );
  }

  // KB 索引装载：对已注册 vault 自动重建内存索引；失败仅 warn 不阻塞启动
  // （buildApp 被 verify 复用：无 vault 行时快速 no-op；目录缺失由 service 内部 warn 跳过）
  try {
    await ensureIndexesLoaded();
  } catch (err) {
    app.log.warn({ err }, 'kb index load skipped');
  }

  return app;
}
