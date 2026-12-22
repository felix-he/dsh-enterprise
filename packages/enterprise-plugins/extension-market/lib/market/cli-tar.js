/**
 * @file CLI 形态转换器
 * @desc 市场插件 tar → 官方安装通道 tar 的形态半：官方通道（dsh plugin --profile
 *   desktop add <tar>）仅对 npm pack 约定形态忠实落位——裸根直属形态会被解包变换提升
 *   一级、目录结构破坏；家族关联包必须以 bundleDependencies 声明从内嵌实体满足依赖，
 *   否则 pnpm 转投 registry 解析（404/版本漂移）。转换 = 全部条目加 package/ 前缀（含
 *   关联包 node_modules/<name> → package/node_modules/<name> 内嵌）+ 主包 package.json
 *   注入 bundleDependencies（已声明则合并去重）。写入方言与 vendored 扩展打包器同族
 *   （确定性 ustar：mtime=0、uid/gid=0、文件 0644 / 目录 0755、超 100 字节路径走
 *   prefix 拆分、结尾双零块）——market 链路读取器（tar-extract.js）可回环解析本产物。
 *   零 npm 依赖（仅 node 内建），零 cordis 依赖。
 * @author felix-he
 */
/* global Buffer */
import { posix } from 'node:path';

const BLOCK = 512;
const PACKAGE_PREFIX = 'package';

function octal(value, length) {
  // 定长八进制 + NUL 结尾（POSIX ustar 数字字段标准形态）
  return value.toString(8).padStart(length, '0') + '\0';
}

// ustar 头写入（与 vendored 扩展打包器同源逻辑复刻——该文件不导出写头，此处独立实现）：
// 路径超 100 字节走 name+prefix 拆分（合计 ≤ 255）；mtime/uid/gid 零值保证确定性
function headerFor(name, mode, size, typeflag) {
  const buf = Buffer.alloc(BLOCK, 0);
  let namePart = name;
  let prefixPart = '';
  if (Buffer.byteLength(name) > 100) {
    let split = -1;
    for (let i = name.length - 1; i > 0; i--) {
      if (name[i] !== '/') continue;
      if (
        Buffer.byteLength(name.slice(i + 1)) <= 100 &&
        Buffer.byteLength(name.slice(0, i)) <= 155
      ) {
        split = i;
        break;
      }
    }
    if (split < 0) {
      throw new Error(`路径超长（ustar name+prefix ≤ 255 字节）：${name}`);
    }
    prefixPart = name.slice(0, split);
    namePart = name.slice(split + 1);
  }
  buf.write(namePart, 0, 100, 'utf8');
  buf.write(octal(mode, 7), 100, 8, 'ascii');
  buf.write(octal(0, 7), 108, 8, 'ascii'); // uid = 0
  buf.write(octal(0, 7), 116, 8, 'ascii'); // gid = 0
  buf.write(octal(size, 11), 124, 12, 'ascii');
  buf.write(octal(0, 11), 136, 12, 'ascii'); // mtime = 0（确定性）
  buf.write('        ', 148, 8, 'ascii'); // chksum 占位（空格求和）
  buf.write(typeflag, 156, 1, 'ascii');
  buf.write('ustar\0', 257, 6, 'ascii'); // magic
  buf.write('00', 263, 2, 'ascii'); // version
  buf.write(prefixPart, 345, 155, 'utf8');
  let sum = 0;
  for (const b of buf) sum += b;
  buf.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii');
  return buf;
}

function pad512(len) {
  const rem = len % BLOCK;
  return rem === 0 ? Buffer.alloc(0) : Buffer.alloc(BLOCK - rem, 0);
}

// 从市场条目清单枚举家族关联包名：node_modules/ 下顶层包（scoped 名取两段）。
// 枚举面覆盖全部条目路径（含缺目录条目的形态），名字去重按码元序输出（确定性）。
function collectSiblingNames(entries) {
  const names = new Set();
  for (const e of entries) {
    if (!e.path.startsWith('node_modules/')) continue;
    const rest = e.path.slice('node_modules/'.length);
    if (rest === '') continue;
    const segments = rest.split('/');
    if (segments[0].startsWith('@') && segments.length >= 2) {
      names.add(`${segments[0]}/${segments[1]}`);
    } else {
      names.add(segments[0]);
    }
  }
  return [...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

// 主包 package.json 注入 bundleDependencies：已声明数组合并去重（保留原有顺序在前），
// 非数组声明（非法形态）直接以关联包名单替换。序列化保持解析顺序（确定性）。
function injectBundleDependencies(pkgText, siblingNames) {
  let pkg;
  try {
    pkg = JSON.parse(pkgText);
  } catch (err) {
    throw new Error(
      `主包 package.json 不是合法 JSON（${err instanceof Error ? err.message : String(err)}）`,
      { cause: err },
    );
  }
  if (siblingNames.length === 0) return { pkgText: JSON.stringify(pkg), pkg };
  const existing = Array.isArray(pkg.bundleDependencies) ? pkg.bundleDependencies : [];
  const merged = [...existing];
  for (const name of siblingNames) {
    if (!merged.includes(name)) merged.push(name);
  }
  pkg.bundleDependencies = merged;
  return { pkgText: JSON.stringify(pkg), pkg };
}

/**
 * 市场插件条目 → 官方安装通道 tar 字节（package/ 前缀 + bundleDependencies 注入）。
 * 输入为市场条目 tar 的解析产物（主包内容在根 + 关联包在 node_modules/<name>/）。
 * @param parsedEntries tar-extract.js parseTarEntries 的条目清单
 * @returns { tarBuffer: Buffer, siblingNames: string[] }——siblingNames 为枚举出的
 *   关联包名（调用方报告与读回核验共用，单一枚举源）
 */
export function buildCliTarBuffer(parsedEntries) {
  if (!Array.isArray(parsedEntries) || parsedEntries.length === 0) {
    throw new Error('市场条目清单为空，无法转换安装包形态');
  }
  const rootPkgEntry = parsedEntries.find((e) => e.type === 'file' && e.path === 'package.json');
  if (!rootPkgEntry) {
    throw new Error('市场条目缺根直属 package.json，无法转换安装包形态');
  }

  const siblingNames = collectSiblingNames(parsedEntries);
  const { pkgText } = injectBundleDependencies(rootPkgEntry.data.toString('utf8'), siblingNames);

  // 首条目 = package 目录条目（npm pack 约定形态）；其后全部条目加 package/ 前缀，
  // 主包 package.json 以注入后的字节替换
  const parts = [headerFor(PACKAGE_PREFIX, 0o755, 0, '5')];
  for (const e of parsedEntries) {
    const path = `${PACKAGE_PREFIX}/${e.path}`;
    if (e.type === 'dir') {
      parts.push(headerFor(posix.normalize(path), 0o755, 0, '5'));
    } else {
      const data = e.path === 'package.json' ? Buffer.from(pkgText, 'utf8') : e.data;
      parts.push(
        headerFor(posix.normalize(path), 0o644, data.length, '0'),
        data,
        pad512(data.length),
      );
    }
  }
  parts.push(Buffer.alloc(BLOCK * 2, 0)); // 结尾双零块（ustar 标准）
  return { tarBuffer: Buffer.concat(parts), siblingNames };
}
