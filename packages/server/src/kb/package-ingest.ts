/**
 * @file zip 上传包解包与安全体检
 * @desc 上传装载一步到位通道的 zip 侧：zip-slip 拒绝、解压炸弹防护（累计字节/entry 数）、
 *   失败全量清理（不留半态）；过滤复制与 staging 原子替换由 loader.ts copyVault 承接（通道分工）。
 * @author felix-he
 */
import { createWriteStream } from 'node:fs';
import { mkdir, readdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import yauzl from 'yauzl';

// entry 数上限（解压炸弹防护第二维）
export const PACKAGE_MAX_ENTRIES = 10000;

export interface ExtractLimits {
  maxBytes: number;
  maxEntries: number;
}

/**
 * entry 名安全规则（对齐 store.ts resolveVaultPath 的路径纪律）：
 * 反斜杠/绝对路径/盘符/NUL/`..`/`.`/空段/超长（>512）→ invalid_entry
 * @param fileName zip 内 entry 名
 * @throws Error invalid_entry
 */
function assertSafeEntryName(fileName: string): void {
  if (
    fileName.length === 0 ||
    fileName.length > 512 ||
    fileName.includes('\\') ||
    fileName.startsWith('/') ||
    fileName.includes(':') ||
    fileName.includes('\0')
  ) {
    throw new Error('invalid_entry');
  }
  for (const seg of fileName.split('/')) {
    if (seg === '' || seg === '.' || seg === '..') throw new Error('invalid_entry');
  }
}

/**
 * yauzl 内建 fileName 校验（decodeStrings 默认开启，逐 entry 自动执行）的 message 前缀；
 * 其规则（.. 段/绝对路径/盘符/反斜杠-需 strictFileNames）与本模块同源 → 统一映射 invalid_entry。
 * 前缀失配的错误（损坏 zip/IO）原样上抛，fail-closed 不放宽
 */
const YAUZL_ENTRY_NAME_ERRORS = [
  'invalid characters in fileName',
  'absolute path: ',
  'invalid relative path: ',
];

/**
 * 安全解包 zip（外层封装）
 * @param buffer zip 字节
 * @param destDir 解包目标目录
 * @param limits 字节 / entry 数上限
 * @throws 解包失败时先清理目标目录再原样上抛
 */
export async function extractZipPackage(
  buffer: Buffer,
  destDir: string,
  limits: ExtractLimits,
): Promise<void> {
  try {
    await extractInto(buffer, destDir, limits);
  } catch (err) {
    // 任何失败（校验 / 超限 / IO / 非 zip）→ 清理整个解包目录后再抛；清理自身失败不掩盖原始错误
    await rm(destDir, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
}

/**
 * 逐 entry 解包：目录 entry 跳过，文件 entry 安全校验（entry 名/符号链接/尺寸）后流式落盘
 * @param buffer zip 字节
 * @param destDir 解包目标目录
 * @param limits 字节 / entry 数上限
 * @throws too_many_entries / package_too_large / invalid_entry 及底层 IO 错误
 */
async function extractInto(buffer: Buffer, destDir: string, limits: ExtractLimits): Promise<void> {
  await mkdir(destDir, { recursive: true });
  // strictFileNames: true —— 反斜杠 entry 名保留原样报错（默认会静默规整为 '/'，绕过拒绝规则）
  const zipfile = await yauzl.fromBufferPromise(buffer, { strictFileNames: true });
  let entriesSeen = 0;
  let bytesWritten = 0;
  try {
    for await (const entry of zipfile.eachEntry()) {
      entriesSeen++;
      if (entriesSeen > limits.maxEntries) throw new Error('too_many_entries');
      if (entry.fileName.endsWith('/')) continue; // 目录 entry：跳过（父目录随文件按需创建）
      assertSafeEntryName(entry.fileName);
      // 符号链接形态（unix mode 位高 16 位 = 0o120000）拒绝
      if (((entry.externalFileAttributes >>> 16) & 0o170000) === 0o120000) {
        throw new Error('invalid_entry');
      }
      // 声明尺寸前置核额（快速失败）；实际写入仍逐 chunk 计数兜底（防尺寸谎报）
      if (bytesWritten + entry.uncompressedSize > limits.maxBytes) {
        throw new Error('package_too_large');
      }
      const target = join(destDir, ...entry.fileName.split('/'));
      await mkdir(dirname(target), { recursive: true });
      const readStream = await zipfile.openReadStreamPromise(entry);
      await pipeline(
        readStream,
        async function* (src: AsyncIterable<Buffer>) {
          for await (const chunk of src) {
            bytesWritten += chunk.length;
            if (bytesWritten > limits.maxBytes) throw new Error('package_too_large');
            yield chunk;
          }
        },
        createWriteStream(target),
      );
    }
  } catch (err) {
    if (err instanceof Error && YAUZL_ENTRY_NAME_ERRORS.some((p) => err.message.startsWith(p))) {
      throw new Error('invalid_entry', { cause: err });
    }
    throw err;
  }
}

/**
 * 单层包裹下钻（Windows 右键压缩文件夹的默认形态）：根层恰一个目录且零散文件 → 以该目录为 vault 根；
 * 只下钻一层不递归；空目录/多目录/有散文件 → 返回原根
 * @param extractDir 解包目录
 * @returns vault 根目录
 */
export async function resolveVaultRoot(extractDir: string): Promise<string> {
  const entries = await readdir(extractDir, { withFileTypes: true });
  const only = entries[0];
  if (entries.length === 1 && only?.isDirectory()) return join(extractDir, only.name);
  return extractDir;
}
