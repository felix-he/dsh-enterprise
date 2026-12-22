/**
 * @file preset 打包器
 * @desc 发布专家 preset_submit 工具的打包事务核心；发布专家登记脚本复用同一实现。
 *   打包映射契约（spec「打包映射契约」定稿，依据官方开发面真机验证）：读取
 *   $DSH_HOME/preset-bundles/<presetId>/ → package.json 契约校验（@local/dsh-<id>-preset 命名 +
 *   dsh.bundle.patch 指向 cordis.patch.yml）→ 排除清单（.tmp/、__pycache__/、*.pyc 开发残留与
 *   运行时缓存）→ cordis.patch.yml 内 customSkillDirs 的 preset-bundles 路径段确定性改写（两种
 *   表达形态，均改为 enterprise/presets/<id>/skills 形态）→ 整目录 tar（tar 根 =
 *   包根）+ patchYaml 抽取。
 *   确定性归档纪律（与发行物 3.5 同族）：路径排序、mtime=0、uid/gid=0、mode 规范化——同内容
 *   重复打包字节一致（服务端幂等三查按 sha256 比对的前提）。
 *   自包含实现（零依赖）：宿主为桌面内插件运行时，无法解析仓库依赖；ustar 写入器按 POSIX 头格式
 *   手写，产物与 tar npm 包解包兼容（verify-preset-submit 经 shared extractTar 回环断言）。
 * @author felix-he
 */
/* global Buffer */
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';

export const MAX_BUNDLE_BYTES = 32 * 1024 * 1024; // 与服务端 P0 限额同值（客户端预检）

// ── 契约校验 ──────────────────────────────────────────────────────────────
/**
 * 校验 preset 目录的开发面产出契约（官方真机实证形态：package.json name = @local/dsh-<presetId>-preset，
 * dsh.bundle.patch 指向包根 cordis.patch.yml）
 * @param {string} dir preset 包目录
 * @param {string} presetId 专家业务标识
 * @returns {{ok: false, reason: string} | {ok: true, patchYaml: string}} 失败给中文原因；成功携带 cordis.patch.yml 原文
 */
export function validateBundleDir(dir, presetId) {
  try {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    if (pkg.name !== `@local/dsh-${presetId}-preset`) {
      return {
        ok: false,
        reason: `package.json name 应为 @local/dsh-${presetId}-preset（开发面契约），实际为 ${String(pkg.name)}`,
      };
    }
    const patchRef = pkg?.dsh?.bundle?.patch;
    if (patchRef !== './cordis.patch.yml' && patchRef !== 'cordis.patch.yml') {
      return {
        ok: false,
        reason: 'package.json 缺少 dsh.bundle.patch 指向 cordis.patch.yml（开发面契约）',
      };
    }
    const patchYaml = readFileSync(join(dir, 'cordis.patch.yml'), 'utf8');
    return { ok: true, patchYaml };
  } catch {
    return {
      ok: false,
      reason: '缺少 package.json 或 cordis.patch.yml（非开发面产出的 preset 目录）',
    };
  }
}

// ── customSkillDirs 路径段改写（核心步骤）──────────────────────────────────
const ARG_FORM_RE = /(['"])preset-bundles\1(\s*,\s*)/g; // 形态一：引号参数段（后随 ', <id>, …'）
const PATH_FORM_RE = /preset-bundles([\\/])/g; // 形态二：路径拼接段（后随 /<id>/skills）

/**
 * customSkillDirs 路径段确定性改写。开发面产出的 patch 内 skill-filesystem 的 customSkillDirs
 * JS 表达式硬编码 preset-bundles/<id>/skills，打包后须指向 enterprise/presets/<id>/skills。
 * 两种表达形态（官方 knowledge-cards 实证 IIFE 内双形态并存）：
 * 形态一（调用式）：dshHomePath('preset-bundles', '<id>', 'skills')；形态二（拼接式）：
 * … + '/preset-bundles/<id>/skills'。均做确定性段改写：preset-bundles 段 → enterprise/presets
 * 段。纯文本替换、无副作用、幂等
 * @param {string} yaml cordis.patch.yml 原文
 * @returns {{yaml: string, changed: boolean}} 改写后全文与是否发生改写
 */
export function rewritePatchYaml(yaml) {
  let changed = false;
  let out = yaml.replace(ARG_FORM_RE, (_m, q, sep) => {
    changed = true;
    return `${q}enterprise${q}${sep}${q}presets${q}${sep}`;
  });
  out = out.replace(PATH_FORM_RE, (_m, sep) => {
    changed = true;
    return `enterprise/presets${sep}`;
  });
  return { yaml: out, changed };
}

// ── 目录收集（排除清单）──────────────────────────────────────────────────
// .tmp/、__pycache__/、*.pyc：开发残留与运行时缓存（官方 knowledge-cards 开发面产出实证存在）
const EXCLUDED_DIRS = new Set(['.tmp', '__pycache__']);
const EXCLUDED_FILE_RE = /\.pyc$/;

function walkDir(dir, rel, entries) {
  for (const name of readdirSync(dir).sort()) {
    if (EXCLUDED_DIRS.has(name)) continue;
    if (EXCLUDED_FILE_RE.test(name)) continue;
    const full = join(dir, name);
    const relPath = rel === '' ? name : `${rel}/${name}`;
    const st = lstatSync(full);
    if (st.isSymbolicLink()) {
      throw new Error(`bundle 内不允许符号链接（跨机必断）：${relPath}`);
    }
    if (st.isDirectory()) {
      entries.push({ path: relPath, type: 'dir' });
      walkDir(full, relPath, entries);
    } else if (st.isFile()) {
      entries.push({ path: relPath, type: 'file', data: readFileSync(full) });
    } else {
      throw new Error(`bundle 内含非常规文件条目：${relPath}`);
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

// ── 打包入口 ─────────────────────────────────────────────────────────────
/**
 * 打包 preset 目录为确定性 bundle tar（整目录，tar 根 = 包根，cordis.patch.yml 为改写后内容——
 * 源目录零改动）
 * @param {string} dir preset 包目录
 * @param {string} presetId 专家业务标识
 * @param {{maxBytes?: number}} [options] 可选项（maxBytes 仅为单测钩子）
 * @returns {{tarBuffer: Buffer, patchYaml: string, sha256: string, fileCount: number}} bundle tar、改写后 patchYaml 全文（供上传表单字段）与指纹
 * @throws {Error} 契约校验失败或体积超限时抛中文 Error（面向 agent/用户）
 */
export function packBundle(dir, presetId, options = {}) {
  const maxBytes = options.maxBytes ?? MAX_BUNDLE_BYTES;
  const validated = validateBundleDir(dir, presetId);
  if (!validated.ok) throw new Error(`契约校验失败：${validated.reason}`);
  const { yaml: rewrittenYaml } = rewritePatchYaml(validated.patchYaml);

  const entries = [];
  walkDir(dir, '', entries);
  // cordis.patch.yml 内容以改写后版本入包（源文件不动）
  for (const e of entries) {
    if (e.type === 'file' && e.path === 'cordis.patch.yml')
      e.data = Buffer.from(rewrittenYaml, 'utf8');
  }

  const parts = [];
  for (const e of entries) {
    if (e.type === 'dir') {
      parts.push(headerFor(posix.normalize(e.path), 0o755, 0, '5'));
    } else {
      parts.push(
        headerFor(posix.normalize(e.path), 0o644, e.data.length, '0'),
        e.data,
        pad512(e.data.length),
      );
    }
  }
  parts.push(Buffer.alloc(BLOCK * 2, 0)); // 结尾双零块（ustar 标准）
  const tarBuffer = Buffer.concat(parts);
  if (tarBuffer.length > maxBytes) {
    throw new Error(
      `打包体积 ${(tarBuffer.length / 1048576).toFixed(1)} MiB 超过 ${Math.floor(maxBytes / 1048576)} MiB 上限，请精简内容`,
    );
  }
  return {
    tarBuffer,
    patchYaml: rewrittenYaml,
    sha256: createHash('sha256').update(tarBuffer).digest('hex'),
    fileCount: entries.filter((e) => e.type === 'file').length,
  };
}
