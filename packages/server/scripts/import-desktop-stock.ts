// dogfood 存量收编：DATA_DIR/updates/win-x64/ 现存 stable.yml + exe
// 按"手工上传历史版本"语义登记（source=manual-upload、status=pending；发布为 current 是后续管理员显式动作）
// exe 复制到 desktop-packages/<platform>/<version>/ 登记存储；updates/win-x64/ 保留为导入源不动（admin 运行态不破坏）
// 幂等：目录/stable.yml 不存在 → 无存量空跑；版本已登记 → 跳过报告；校验/落库失败 → 清理半成品，无半登记残留
// 用法：pnpm --filter @dsh-enterprise/server exec tsx scripts/import-desktop-stock.ts
import '../src/env.js';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { copyFile, mkdir, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { db } from '../src/db/index.js';
import { desktopPackages } from '../src/db/schema.js';
import { dataDir } from '../src/presets/bundle-store.js';
import { DESKTOP_FEED_MANIFEST_STABLE, uuidv7 } from '@dsh-enterprise/shared';

const PLATFORM = 'win-x64';

// electron-builder feed yml 定向解析：顶层标量 + files 列表 [{url,sha512,size}]（官方清单已知格式）；
// 引号剥除、纯数字转 number，未知行尽力保留——导入与官方检测共用此格式契约
function parseFeedYml(text: string): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  const files: Record<string, unknown>[] = [];
  let entry: Record<string, unknown> | null = null;
  for (const raw of text.split(/\r?\n/)) {
    if (raw.trim() === '' || raw.trimStart().startsWith('#')) continue;
    if (/^\S/.test(raw)) {
      // 顶层行：files: 开列表；其余 key: value
      const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(raw);
      if (!kv || kv[1] === undefined || kv[2] === undefined) continue;
      entry = null;
      if (kv[1] === 'files' && kv[2].trim() === '') continue;
      root[kv[1]] = parseScalar(kv[2]);
    } else {
      const item = /^\s*-\s+(.*)$/.exec(raw);
      if (item) {
        entry = {};
        files.push(entry);
      }
      const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(item?.[1] ?? raw.trim());
      if (kv && kv[1] !== undefined && kv[2] !== undefined && entry)
        entry[kv[1]] = parseScalar(kv[2]);
    }
  }
  if (files.length > 0) root.files = files;
  return root;
}

function parseScalar(v: string): unknown {
  const s = v.trim();
  if (s === '') return null;
  if ((s.startsWith("'") && s.endsWith("'")) || (s.startsWith('"') && s.endsWith('"'))) {
    return s.slice(1, -1);
  }
  return /^\d+$/.test(s) ? Number(s) : s;
}

async function sha512Base64(absPath: string): Promise<string> {
  const hash = createHash('sha512');
  for await (const chunk of createReadStream(absPath)) hash.update(chunk);
  return hash.digest('base64');
}

export interface StockImportResult {
  outcome: 'empty' | 'imported' | 'skipped';
  version?: string;
  exePath?: string; // 相对 DATA_DIR
  sha512?: string;
  size?: number;
}

export async function importDesktopStock(): Promise<StockImportResult> {
  const feedDir = join(dataDir(), 'updates', 'win-x64');
  const ymlPath = join(feedDir, DESKTOP_FEED_MANIFEST_STABLE);
  if (!existsSync(ymlPath)) return { outcome: 'empty' }; // 目录不存在或无 stable.yml → 无存量

  const yml = parseFeedYml(readFileSync(ymlPath, 'utf8'));
  const version = yml.version == null ? null : String(yml.version);
  if (!version) throw new Error(`${basename(ymlPath)} 缺少 version，无法导入`);

  // files[] 中找本平台 exe（url 为相对文件名；官方 feed 可能伴 blockmap 等非 exe 条目）
  const files = Array.isArray(yml.files) ? (yml.files as Record<string, unknown>[]) : [];
  const exe = files.find((f) => typeof f.url === 'string' && /\.exe$/i.test(f.url));
  if (!exe || typeof exe.url !== 'string') {
    throw new Error(`${basename(ymlPath)} files[] 缺少 exe 条目（url），无法导入`);
  }
  const expected =
    typeof exe.sha512 === 'string'
      ? exe.sha512
      : typeof yml.sha512 === 'string'
        ? yml.sha512
        : null;
  if (!expected) throw new Error(`files[] 与顶层均无 sha512，无法校验 ${exe.url}`);

  // 版本已登记 → 跳过（幂等；先查库再复制，避免无谓搬移数百 MB）
  const registered = await db
    .select({ id: desktopPackages.id })
    .from(desktopPackages)
    .where(and(eq(desktopPackages.version, version), eq(desktopPackages.platform, PLATFORM)))
    .limit(1);
  if (registered.length > 0) return { outcome: 'skipped', version };

  const srcAbs = join(feedDir, exe.url);
  if (!existsSync(srcAbs)) {
    throw new Error(`exe 不存在：${exe.url}（清单与 feed 目录内容不一致）`);
  }
  const size = statSync(srcAbs).size; // size 取文件系统实测值

  // 复制登记存储（updates/win-x64/ 只读不动）；后续任一步失败清半成品 → 无半登记残留
  const destRel = join('desktop-packages', PLATFORM, version, exe.url);
  const destAbs = join(dataDir(), destRel);
  await mkdir(dirname(destAbs), { recursive: true });
  await rm(destAbs, { force: true });
  await copyFile(srcAbs, destAbs);
  try {
    const actual = await sha512Base64(destAbs);
    if (actual !== expected) {
      throw new Error(`sha512 校验失败：${exe.url} 实算 ${actual} ≠ yml 声明 ${expected}，不登记`);
    }
    await db.insert(desktopPackages).values({
      id: uuidv7(),
      version,
      platform: PLATFORM,
      source: 'manual-upload',
      status: 'pending',
      exePath: destRel,
      exeSha512: actual,
      exeSize: size,
      ymlData: yml, // 按原 yml 结构回填（清单由登记数据渲染——feed 登记驱动）
    });
    return { outcome: 'imported', version, exePath: destRel, sha512: actual, size };
  } catch (err) {
    await rm(destAbs, { force: true }); // 落库/校验失败反向清理（bundle-store 同款幂等三查）
    throw err;
  }
}

const invokedDirectly =
  process.argv[1] && import.meta.filename === process.argv[1].replace(/\.m?js$/, '.ts');
if (invokedDirectly) {
  try {
    const r = await importDesktopStock();
    if (r.outcome === 'empty')
      console.log(`无存量，空跑（DATA_DIR/updates/win-x64/ 无 ${DESKTOP_FEED_MANIFEST_STABLE}）`);
    else if (r.outcome === 'skipped') console.log(`版本 ${r.version} 已登记，跳过`);
    else
      console.log(
        `存量导入成功：version=${r.version} → ${r.exePath}（sha512=${r.sha512}，size=${r.size}）`,
      );
  } catch (err) {
    console.error(`存量导入失败: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  }
}
