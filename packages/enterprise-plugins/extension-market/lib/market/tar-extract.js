/**
 * @file 市场条目 tar 读取器
 * @desc 技能安装事务的解包半：把市场技能条目 tar（根直属 <name>/ 全内容）解析为内存条目
 *   清单，校验全通过才产出——安装侧据此清空重建落位，任一失败抛中文 Error、不触文件
 *   系统（目标内容零破坏）。读取方言 = vendored 扩展打包器（lib/extension-pack.js）的
 *   严格 ustar 子集：magic "ustar\0" + version "00"、typeflag 仅常规文件 0 与目录 5、
 *   超长路径走 prefix 拆分、定长八进制数字字段、结尾双零块——市场链路工具恒产该方言，
 *   GNU longname / pax 等变体一律拒绝（诚实边界：手搓异格式条目安装失败）。路径安全
 *   守卫（绝对路径 posix/win32 双判、.. 段、反斜杠、空段）在解析层前置，解包写入侧
 *   不再重复防御。零 npm 依赖（仅 node 内建）——插件运行时无法解析仓库依赖，与打包器
 *   同为单文件零依赖形态。
 * @author felix-he
 */
/* global Buffer */
import { posix, win32 } from 'node:path';

const BLOCK = 512;

// 头字段区间（ustar 标准布局，与打包器写入区间一一对应）
const NAME_RANGE = [0, 100];
const SIZE_RANGE = [124, 136];
const CHKSUM_RANGE = [148, 156];
const TYPEFLAG_INDEX = 156;
const MAGIC_RANGE = [257, 263];
const VERSION_RANGE = [263, 265];
const PREFIX_RANGE = [345, 500];

// 定长字符串字段（NUL 填充）读取：截到首个 NUL，无 NUL 用满区间（UTF-8 序列内无 0x00，安全）
function readCStringField(buf, [start, end]) {
  let stop = end;
  for (let i = start; i < end; i++) {
    if (buf[i] === 0) {
      stop = i;
      break;
    }
  }
  return buf.toString('utf8', start, stop);
}

// 定长八进制数字字段读取：容忍首尾空白/NUL 填充（八进制数字集为有效主体）；无有效数字返回 null
function parseOctalField(buf) {
  let start = 0;
  let end = buf.length;
  while (start < end && (buf[start] === 32 || buf[start] === 0)) start++;
  while (end > start && (buf[end - 1] === 32 || buf[end - 1] === 0)) end--;
  if (end <= start) return null;
  let value = 0;
  for (let i = start; i < end; i++) {
    const digit = buf[i] - 48; // '0'
    if (digit < 0 || digit > 7) return null; // 非八进制（GNU base-256 高位等异形态同在此拒绝）
    value = value * 8 + digit;
  }
  return value;
}

function isAllZero(buf) {
  for (const b of buf) {
    if (b !== 0) return false;
  }
  return true;
}

// 条目路径守卫：解包写入侧的目标路径完全来自该字符串，任何可解释为路径的形态都拒绝
function assertSafeEntryPath(path) {
  if (path === '') throw new Error('条目路径为空');
  if (path.includes('\\')) {
    throw new Error(`条目路径含反斜杠（防解包路径穿越）：${path}`);
  }
  if (posix.isAbsolute(path) || win32.isAbsolute(path)) {
    throw new Error(`条目路径为绝对路径（防解包路径穿越）：${path}`);
  }
  if (path.split('/').some((s) => s === '' || s === '..')) {
    throw new Error(`条目路径含空段或 .. 段（防解包路径穿越）：${path}`);
  }
}

/**
 * 解析市场条目 tar 为条目清单（严格校验，任一失败抛中文 Error、不产出部分结果）
 * @param tarBuffer 条目 tar 字节（市场下载产物）
 * @returns 条目清单 [{ path, type: 'dir' | 'file', data?: Buffer }]（文件条目 data 为字节切片）
 */
export function parseTarEntries(tarBuffer) {
  if (!Buffer.isBuffer(tarBuffer) || tarBuffer.length === 0) {
    throw new Error('归档为空或不是二进制缓冲区');
  }
  const entries = [];
  let offset = 0;
  while (offset < tarBuffer.length) {
    if (tarBuffer.length - offset < BLOCK) {
      throw new Error(`归档在偏移 ${offset} 处截断（头块不足 512 字节）`);
    }
    const header = tarBuffer.subarray(offset, offset + BLOCK);
    if (isAllZero(header)) {
      // 结尾零块：其后剩余必须全零且按块对齐（打包器恒产双零块；任何尾随字节都是垃圾）
      const rest = tarBuffer.subarray(offset);
      if (rest.length % BLOCK !== 0 || !isAllZero(rest)) {
        throw new Error('归档结尾存在块外尾随垃圾（零块后仍有非零或非对齐内容）');
      }
      break;
    }

    // 校验和（头 512 字节按无符号字节求和，chksum 区间按空格求和——与打包器写入口径一致）
    const storedChksum = parseOctalField(header.subarray(CHKSUM_RANGE[0], CHKSUM_RANGE[1]));
    if (storedChksum === null) {
      throw new Error('tar 头校验和字段非法（非八进制数字）');
    }
    let chksum = 0;
    for (let i = 0; i < BLOCK; i++) {
      chksum += i >= CHKSUM_RANGE[0] && i < CHKSUM_RANGE[1] ? 32 : header[i];
    }
    if (chksum !== storedChksum) {
      throw new Error('tar 头校验和不符（归档损坏）');
    }

    // 方言面：magic + version（GNU longname / pax 等变体在 typeflag 层另拒）
    if (readLatin1(header, MAGIC_RANGE) !== 'ustar\0') {
      throw new Error('tar 头 magic 非 ustar（不支持该归档方言）');
    }
    if (readLatin1(header, VERSION_RANGE) !== '00') {
      throw new Error('tar 头 version 非 00（不支持该归档方言）');
    }

    const typeflag = String.fromCharCode(header[TYPEFLAG_INDEX]);
    if (typeflag !== '0' && typeflag !== '5') {
      throw new Error(
        `不支持的 tar 条目类型「${typeflag}」（仅支持常规文件与目录；符号链接与 GNU/pax 扩展头均拒绝）`,
      );
    }

    const size = parseOctalField(header.subarray(SIZE_RANGE[0], SIZE_RANGE[1]));
    if (size === null) {
      throw new Error('tar 头 size 字段非法（非八进制数字）');
    }
    if (typeflag === '5' && size !== 0) {
      throw new Error('目录条目携带非零 size（方言违例，偏移将失准）');
    }

    const name = readCStringField(header, NAME_RANGE);
    const prefix = readCStringField(header, PREFIX_RANGE);
    if (name === '') throw new Error('tar 头 name 字段为空');
    const path = prefix === '' ? name : `${prefix}/${name}`;
    assertSafeEntryPath(path);

    offset += BLOCK;
    if (typeflag === '0') {
      if (offset + size > tarBuffer.length) {
        throw new Error(`归档在条目「${path}」处截断（数据不足声明的 ${size} 字节）`);
      }
      const padded = Math.ceil(size / BLOCK) * BLOCK;
      if (offset + padded > tarBuffer.length) {
        throw new Error(`归档在条目「${path}」处截断（数据填充块不足）`);
      }
      entries.push({ path, type: 'file', data: tarBuffer.subarray(offset, offset + size) });
      offset += padded;
    } else {
      entries.push({ path, type: 'dir' });
    }
  }
  return entries;
}

// 区间按 latin1 读（magic/version 为纯 ASCII 定长字段，无多字节语义）
function readLatin1(buf, [start, end]) {
  let out = '';
  for (let i = start; i < end; i++) out += String.fromCharCode(buf[i]);
  return out;
}
