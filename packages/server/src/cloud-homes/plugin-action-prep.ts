/**
 * @file 已发布插件的 CLI tar
 * @desc 仅对已发布条目把源码包转成官方 CLI 可消费的 tar，留在内存里交给监督进程。不写云 home 目录。
 * @author felix-he
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { extensions, extensionVersions } from '../db/schema.js';
import { extensionBundleAbsPath } from '../extensions/store.js';
// @ts-expect-error 控制面复用市场 CLI 形态转换（无声明文件）
import { buildCliTarBuffer } from '../../../enterprise-plugins/extension-market/lib/market/cli-tar.js';
// @ts-expect-error 市场 tar 解析（无声明文件）
import { parseTarEntries } from '../../../enterprise-plugins/extension-market/lib/market/tar-extract.js';

export interface PublishedPluginRow {
  extensionId: string;
  name: string;
  version: string;
  sha256: string;
  bundlePath: string;
}

export async function findPublishedPluginByEntryName(
  entryName: string,
): Promise<PublishedPluginRow | null> {
  const extRows = await db
    .select({ id: extensions.id, name: extensions.name, type: extensions.type })
    .from(extensions)
    .where(eq(extensions.name, entryName))
    .limit(1);
  const ext = extRows[0];
  if (!ext || ext.type !== 'plugin') return null;
  const verRows = await db
    .select({
      version: extensionVersions.version,
      sha256: extensionVersions.sha256,
      status: extensionVersions.status,
      bundlePath: extensionVersions.bundlePath,
    })
    .from(extensionVersions)
    .where(
      and(eq(extensionVersions.extensionId, ext.id), eq(extensionVersions.status, 'published')),
    )
    .orderBy(desc(extensionVersions.createdAt))
    .limit(1);
  const ver = verRows[0];
  if (!ver) return null;
  return {
    extensionId: ext.id,
    name: ext.name,
    version: ver.version,
    sha256: ver.sha256,
    bundlePath: ver.bundlePath,
  };
}

async function readBundleBuffer(bundleRelPath: string): Promise<Buffer> {
  const abs = extensionBundleAbsPath(bundleRelPath);
  const chunks: Buffer[] = [];
  await new Promise<void>((resolve, reject) => {
    createReadStream(abs)
      .on('data', (c) => chunks.push(Buffer.from(c)))
      .on('end', () => resolve())
      .on('error', reject);
  });
  return Buffer.concat(chunks);
}

/** 把已发布插件打成官方 CLI tar。不落盘。校验失败时抛出错误码。 */
export async function buildPublishedPluginCliTar(row: PublishedPluginRow): Promise<Buffer> {
  const tarBuffer = await readBundleBuffer(row.bundlePath);
  const computed = createHash('sha256').update(tarBuffer).digest('hex');
  if (computed !== row.sha256) throw new Error('sha256_mismatch');

  const entries = parseTarEntries(tarBuffer);
  const rootPkg = entries.find(
    (e: { path: string; type: string }) => e.type === 'file' && e.path === 'package.json',
  );
  if (!rootPkg) throw new Error('invalid_bundle');
  const root = JSON.parse(rootPkg.data.toString('utf8')) as { name?: string; version?: string };
  if (root.name !== row.name || root.version !== row.version) throw new Error('bundle_mismatch');

  return buildCliTarBuffer(entries).tarBuffer as Buffer;
}
