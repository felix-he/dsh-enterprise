/**
 * @file 扩展打包器
 * @desc 插件市场「扩展条目 tar」的产出件，服务端与企业插件运行时共用。传输对象契约：市场全链
 *   （提交 → 审核 → 发布 → 安装）以扩展条目 tar 传输，服务端幂等判定按 sha256 比对——打包必须
 *   字节级确定（同内容 → 同字节 → 同 sha256）。两个入口：
 *   packPluginSource：插件源码 tar。主包内容落 tar 根（package.json、cordis.patch.yml 在第一层，
 *     tarball 根即 package.json，安装侧可直接按 tarball 消费）；关联包按各自 package.json name 落
 *     node_modules/<name>/（名称取自包内声明，不由调用方传入），按名称排序入包（与传入顺序无关）。
 *   packSkillDir：技能目录 tar。条目全部拍平为根直属 <name>/ 一层（挂载顶层目录 = 技能名）；
 *     内容体忠实——不排除 node_modules 与 lockfile、不做 frontmatter 校验（有效性由运行时前置
 *     证明：候选集取自本机已装载目录，体积上限兜底）。
 *   确定性归档纪律（与 enterprise-plugins/enterprise-publish/lib/pack.js 同族）：逐层
 *   readdirSync().sort() 收集、mtime=0、uid/gid=0、uname/gname 空、文件 mode 0644 / 目录 0755、
 *   ustar 头手写（超 100 字节路径走 prefix 拆分）、结尾双零块——同内容重复打包字节一致。
 *   自包含实现（零 npm 依赖，仅 node 内置）：桌面内插件运行时无法解析仓库依赖，以整文件拷贝
 *   方式 vendor 本模块进常驻插件，单文件零依赖形态即为此设计；产物与 tar npm 包解包兼容
 *   （单测经 shared extractTar 回环断言）。
 * @author felix-he
 */
/* global Buffer */
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, posix, win32 } from 'node:path';

export const MAX_EXTENSION_BYTES = 64 * 1024 * 1024; // 插件/技能两类同值的固定松上限（不做配置项）

// ── 契约校验 ──────────────────────────────────────────────────────────────
// 读入 package.json；缺失/不可读/不可解析均抛中文 Error（说明具体原因，供 agent 与用户定位）
function readPackageJson(dir, kind) {
  const pkgPath = join(dir, 'package.json');
  let raw;
  try {
    raw = readFileSync(pkgPath, 'utf8');
  } catch {
    throw new Error(`契约校验失败：${kind}目录缺少 package.json 或不可读：${dir}`);
  }
  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new Error(`契约校验失败：${kind}package.json 不是合法 JSON：${pkgPath}（${err.message}）`, { cause: err });
  }
}

// 包名守卫（主包与关联包全部适用）：name 将拼进 tar 条目路径 node_modules/<name>/…，
// 任何可解释为路径的形态都构成解包侧路径穿越面——空名、反斜杠、.. 段、绝对路径（posix 与
// win32 都判，Windows 盘符形态 C:\x 含反斜杠先行拦截）一律拒绝。
function assertSafePackageName(name, kind) {
  if (typeof name !== 'string' || name === '') {
    throw new Error(`契约校验失败：${kind}package.json name 为空或非字符串（防 tar 路径穿越）：${String(name)}`);
  }
  if (name.includes('\\')) {
    throw new Error(`契约校验失败：${kind}package.json name 含反斜杠（防 tar 路径穿越）：${name}`);
  }
  if (name === '..' || name.split('/').includes('..')) {
    throw new Error(`契约校验失败：${kind}package.json name 含 .. 路径段（防 tar 路径穿越）：${name}`);
  }
  if (posix.isAbsolute(name) || win32.isAbsolute(name)) {
    throw new Error(`契约校验失败：${kind}package.json name 为绝对路径（防 tar 路径穿越）：${name}`);
  }
}

// 目录存在性判定（statSync 不跟随符号链接由 lstat 负责，此处仅确认入口可读且为目录）
function isDirectory(path) {
  let st;
  try {
    st = statSync(path);
  } catch {
    st = undefined;
  }
  return Boolean(st?.isDirectory());
}

function isFile(path) {
  let st;
  try {
    st = statSync(path);
  } catch {
    st = undefined;
  }
  return Boolean(st?.isFile());
}

// ── 目录收集（排除清单）──────────────────────────────────────────────────
// 两域共用：开发残留与运行时缓存（enterprise-publish 打包实证清单）
const EXCLUDED_DIRS = new Set(['.tmp', '__pycache__']);
const EXCLUDED_FILE_RE = /\.pyc$/;
// 插件域追加：依赖实体与 lockfile 不入包（安装时按 package.json 范围解析，与官方插件管理器一致）
const PLUGIN_EXCLUDED_DIRS = new Set(['node_modules']);
const PLUGIN_EXCLUDED_FILES = new Set(['pnpm-lock.yaml', 'package-lock.json', 'yarn.lock', 'npm-shrinkwrap.json']);

// 逐层 readdirSync().sort()（码元序，跨机确定）收集；lstat 判型：符号链接与非常规条目跨机必断，拒绝。
// pluginDomain 为 true 时追加插件域排除；技能域内容体忠实，仅排除开发残留与运行时缓存。
function walkDir(dir, rel, entries, pluginDomain) {
  for (const name of readdirSync(dir).sort()) {
    if (EXCLUDED_DIRS.has(name) || EXCLUDED_FILE_RE.test(name)) continue;
    if (pluginDomain && (PLUGIN_EXCLUDED_DIRS.has(name) || PLUGIN_EXCLUDED_FILES.has(name))) continue;
    const full = join(dir, name);
    const relPath = rel === '' ? name : `${rel}/${name}`;
    const st = lstatSync(full);
    if (st.isSymbolicLink()) {
      throw new Error(`扩展内容内不允许符号链接（跨机必断）：${relPath}`);
    }
    if (st.isDirectory()) {
      entries.push({ path: relPath, type: 'dir' });
      walkDir(full, relPath, entries, pluginDomain);
    } else if (st.isFile()) {
      entries.push({ path: relPath, type: 'file', data: readFileSync(full) });
    } else {
      throw new Error(`扩展内容内含非常规文件条目：${relPath}`);
    }
  }
}

// ── ustar 写入器（确定性）────────────────────────────────────────────────
const BLOCK = 512;

function octal(value, length) {
  // 定长八进制 + NUL 结尾（POSIX ustar 数字字段标准形态）
  return value.toString(8).padStart(length, '0') + '\0';
}

function headerFor(name, mode, size, typeflag) {
  const buf = Buffer.alloc(BLOCK, 0);
  // 路径拆分：name ≤ 100，超长走 prefix（ustar 标准字段，合计 ≤ 255）
  let namePart = name;
  let prefixPart = '';
  if (Buffer.byteLength(name) > 100) {
    // 找最右分隔符使两侧均落在字段上限内（prefix ≤ 155 且 name ≤ 100）
    let split = -1;
    for (let i = name.length - 1; i > 0; i--) {
      if (name[i] !== '/') continue;
      if (Buffer.byteLength(name.slice(i + 1)) <= 100 && Buffer.byteLength(name.slice(0, i)) <= 155) {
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
  // 校验和：头 512 字节按无符号字节求和
  let sum = 0;
  for (const b of buf) sum += b;
  buf.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii');
  return buf;
}

function pad512(len) {
  const rem = len % BLOCK;
  return rem === 0 ? Buffer.alloc(0) : Buffer.alloc(BLOCK - rem, 0);
}

// ── 打包收尾 ─────────────────────────────────────────────────────────────
// 条目 → 确定性 tar + sha256；fileCount 只计文件条目；超限抛中文错误（maxBytes 仅为单测钩子）
function finalizeTar(entries, maxBytes) {
  const parts = [];
  let fileCount = 0;
  for (const e of entries) {
    if (e.type === 'dir') {
      parts.push(headerFor(posix.normalize(e.path), 0o755, 0, '5'));
    } else {
      parts.push(headerFor(posix.normalize(e.path), 0o644, e.data.length, '0'), e.data, pad512(e.data.length));
      fileCount += 1;
    }
  }
  parts.push(Buffer.alloc(BLOCK * 2, 0)); // 结尾双零块（ustar 标准）
  const tarBuffer = Buffer.concat(parts);
  if (tarBuffer.length > maxBytes) {
    throw new Error(
      `打包体积 ${(tarBuffer.length / 1048576).toFixed(1)} MiB 超过 ${Math.floor(maxBytes / 1048576)} MiB 上限，请精简内容`,
    );
  }
  return { tarBuffer, fileCount, sha256: createHash('sha256').update(tarBuffer).digest('hex') };
}

// ── 插件源码打包入口 ─────────────────────────────────────────────────────
export function packPluginSource(mainDir, siblings = [], options = {}) {
  const maxBytes = options.maxBytes ?? MAX_EXTENSION_BYTES;

  if (!isDirectory(mainDir)) {
    throw new Error(`契约校验失败：主包目录不存在或不可读：${mainDir}`);
  }

  const mainPkg = readPackageJson(mainDir, '主包');
  if (typeof mainPkg?.name !== 'string' || mainPkg.name === '') {
    throw new Error(`契约校验失败：主包 package.json 缺少非空 name 字符串：${join(mainDir, 'package.json')}`);
  }
  if (typeof mainPkg?.version !== 'string' || mainPkg.version === '') {
    throw new Error(`契约校验失败：主包 package.json 缺少非空 version 字符串：${join(mainDir, 'package.json')}`);
  }
  assertSafePackageName(mainPkg.name, '主包');
  const patchRef = mainPkg?.dsh?.bundle?.patch;
  if (patchRef !== './cordis.patch.yml' && patchRef !== 'cordis.patch.yml') {
    throw new Error(`契约校验失败：主包 package.json 缺少 dsh.bundle.patch 指向 cordis.patch.yml（插件包契约）：${join(mainDir, 'package.json')}`);
  }
  const patchPath = join(mainDir, 'cordis.patch.yml');
  if (!isFile(patchPath)) {
    throw new Error(`契约校验失败：主包缺少包根 cordis.patch.yml（dsh.bundle.patch 所指）：${patchPath}`);
  }

  // 关联包只要求 package.json 与非空 name（version 不要求——主包为家族版本权威）
  const siblingInfos = [];
  for (const sibDir of siblings) {
    const pkg = readPackageJson(sibDir, '关联包');
    if (typeof pkg?.name !== 'string' || pkg.name === '') {
      throw new Error(`契约校验失败：关联包 package.json 缺少非空 name 字符串：${join(sibDir, 'package.json')}`);
    }
    assertSafePackageName(pkg.name, '关联包');
    siblingInfos.push({ dir: sibDir, name: pkg.name });
  }

  // 重名拒绝：同名关联包将互相覆盖 node_modules/<name> 布局
  const seen = new Set([mainPkg.name]);
  for (const sib of siblingInfos) {
    if (sib.name === mainPkg.name) {
      throw new Error(`契约校验失败：关联包与主包重名（${sib.name}）：${sib.dir}`);
    }
    if (seen.has(sib.name)) {
      throw new Error(`契约校验失败：关联包彼此重名（${sib.name}）：${sib.dir}`);
    }
    seen.add(sib.name);
  }

  // 按名称排序（码元序，跨机确定；localeCompare 有本地化漂移，不用）
  siblingInfos.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  // 主包内容在 tar 根（不为主包根发目录条目：tar 根 = 包根）
  const entries = [];
  walkDir(mainDir, '', entries, true);
  if (siblingInfos.length > 0) {
    // 有关联包时合成 node_modules 目录条目；scope 名（如 @scope/pkg）还需合成 node_modules/@scope（去重）
    entries.push({ path: 'node_modules', type: 'dir' });
    const scopes = new Set();
    for (const sib of siblingInfos) {
      if (sib.name.startsWith('@') && sib.name.includes('/')) {
        scopes.add(`node_modules/${sib.name.split('/')[0]}`);
      }
    }
    for (const scope of [...scopes].sort()) entries.push({ path: scope, type: 'dir' });
    for (const sib of siblingInfos) walkDir(sib.dir, `node_modules/${sib.name}`, entries, true);
  }

  const { tarBuffer, fileCount, sha256 } = finalizeTar(entries, maxBytes);
  return { tarBuffer, sha256, fileCount, mainName: mainPkg.name, mainVersion: mainPkg.version };
}

// ── 技能目录打包入口 ─────────────────────────────────────────────────────
export function packSkillDir(skillDir, options = {}) {
  const maxBytes = options.maxBytes ?? MAX_EXTENSION_BYTES;

  const skillName = basename(skillDir);
  if (skillName === '' || skillName === '.' || skillName === '..' || skillName.includes('/') || skillName.includes('\\')) {
    throw new Error(`契约校验失败：技能目录名不合法（须为不含路径分隔符与 .. 的单段非空名称）：${skillDir}`);
  }
  if (!isDirectory(skillDir)) {
    throw new Error(`契约校验失败：技能目录不存在或不可读：${skillDir}`);
  }
  const skillMdPath = join(skillDir, 'SKILL.md');
  if (!isFile(skillMdPath)) {
    throw new Error(`契约校验失败：技能目录缺根直属 SKILL.md 文件：${skillMdPath}`);
  }

  // 先发 <skillName> 目录条目，再以 <skillName>/ 为前缀 walk 子内容（全部条目位于根直属一层）
  const entries = [{ path: skillName, type: 'dir' }];
  walkDir(skillDir, skillName, entries, false);
  const { tarBuffer, fileCount, sha256 } = finalizeTar(entries, maxBytes);
  return { tarBuffer, sha256, fileCount, skillName };
}
