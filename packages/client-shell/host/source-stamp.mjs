/**
 * @file WebView2 宿主源戳
 * @desc 对 host/src、host/vendor、host/build.ps1 做相对路径哈希。路径不含盘符，
 *   Windows 编译机与 Linux 镜像构建比对的是同一份源码。host.exe 本身不参与哈希，
 *   它必须与本次 --write 同时产出。
 * @author felix-he
 */
import { createHash } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const hostDir = dirname(fileURLToPath(import.meta.url));
const hostExe = join(hostDir, 'host.exe');
const stampPath = join(hostDir, '.src-stamp');

/**
 * @param {string} dir 宿主目录（含 src、vendor、build.ps1）
 * @returns {Promise<string>} sha256 hex
 */
export async function hostSourceStamp(dir) {
  const files = [];
  await walk(join(dir, 'src'), 'src', files);
  await walk(join(dir, 'vendor'), 'vendor', files);
  files.push('build.ps1');
  files.sort();
  const hash = createHash('sha256');
  for (const rel of files) {
    hash.update(rel);
    hash.update(await readFile(join(dir, rel)));
  }
  return hash.digest('hex');
}

/**
 * @param {string} abs 目录绝对路径
 * @param {string} rel posix 相对路径
 * @param {string[]} files 收集到的相对路径
 */
async function walk(abs, rel, files) {
  for (const ent of await readdir(abs, { withFileTypes: true })) {
    const childRel = `${rel}/${ent.name}`;
    if (ent.isDirectory()) await walk(join(abs, ent.name), childRel, files);
    else if (ent.isFile()) files.push(childRel);
  }
}

async function writeStamp() {
  const stamp = await hostSourceStamp(hostDir);
  await writeFile(stampPath, `${stamp}\n`, 'utf8');
  console.log(`宿主源戳已写入 ${stampPath}`);
}

async function checkStamp() {
  if (!existsSync(hostExe)) {
    console.error(
      '缺少 packages/client-shell/host/host.exe。在 Windows 上执行 packages/client-shell/host/build.ps1，再把 host.exe 与 .src-stamp 放到构建目录。',
    );
    process.exit(1);
  }
  if (!existsSync(stampPath)) {
    console.error(
      '缺少 packages/client-shell/host/.src-stamp。它由 build.ps1 与 host.exe 一起生成，不要单独拷贝 exe。',
    );
    process.exit(1);
  }
  const recorded = (await readFile(stampPath, 'utf8')).trim();
  const current = await hostSourceStamp(hostDir);
  if (recorded !== current) {
    console.error(
      'host.exe 与当前宿主源码不一致。在 Windows 上重新执行 packages/client-shell/host/build.ps1，并将 host.exe 与 .src-stamp 一起更新到构建目录。',
    );
    process.exit(1);
  }
  console.log('宿主源戳与源码一致');
}

function invokedDirectly() {
  const entry = process.argv[1];
  if (!entry) return false;
  return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
}

if (invokedDirectly()) {
  const mode = process.argv[2];
  if (mode === '--write') {
    await writeStamp();
  } else if (mode === '--check') {
    await checkStamp();
  } else {
    console.error('用法：node source-stamp.mjs --write | --check');
    process.exit(1);
  }
}
