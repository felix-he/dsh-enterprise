/**
 * @file 发行物清单与签名
 * @desc manifest.json：确定性序列化（files 按 path 排序、POSIX 路径、固定 key 序、LF）；
 *   manifest.sig：ed25519 分离签名（keyId = 公钥 SPKI sha256 前 16 hex，轮换识别）；
 *   验签双关：清单签名 + 目录树逐文件比对（防篡改/夹带/缺失）
 * @author felix-he
 */
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  sign as cryptoSign,
  verify as cryptoVerify,
} from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

export const MANIFEST_FILE = 'manifest.json';
export const SIGNATURE_FILE = 'manifest.sig';
export const MANIFEST_FORMAT = 'dsh-enterprise-manifest';
export const MANIFEST_SPEC_VERSION = 1;

export interface ManifestMeta {
  artifactId: string;
  artifactVersion: string;
}

export interface VerifyResult {
  ok: boolean;
  errors: string[];
}

const toPosix = (p: string): string => p.split(sep).join('/');

interface FileEntry {
  full: string;
  rel: string;
}

/**
 * 递归收集目录内文件条目
 * @param dir 扫描根目录
 * @param excludes 按文件名匹配的排除集合
 * @returns 按 POSIX 相对路径码元序排序的 { full, rel } 条目
 */
function listFiles(dir: string, excludes: Set<string>): FileEntry[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const name of readdirSync(d)) {
      const full = join(d, name);
      const st = statSync(full);
      if (st.isDirectory()) walk(full);
      else if (!excludes.has(name)) out.push(full);
    }
  };
  walk(dir);
  return out
    .map((full) => ({ full, rel: toPosix(relative(dir, full)) }))
    .sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
}

/**
 * 生成确定性清单（UTF-8 字节，统一 \n 结尾）
 * @param dir 发行物目录
 * @param meta 制品标识与版本
 */
export function generateManifest(dir: string, meta: ManifestMeta): Buffer {
  const files = listFiles(dir, new Set([MANIFEST_FILE, SIGNATURE_FILE]));
  const entries = files.map(({ full, rel }) => {
    const buf = readFileSync(full);
    return { path: rel, sha256: createHash('sha256').update(buf).digest('hex'), size: buf.length };
  });
  // 固定 key 顺序（依赖对象字面量插入序），确定性序列化
  const manifest = {
    format: MANIFEST_FORMAT,
    specVersion: MANIFEST_SPEC_VERSION,
    artifactId: meta.artifactId,
    artifactVersion: meta.artifactVersion,
    fileCount: entries.length,
    files: entries,
  };
  return Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8');
}

/**
 * 计算签名 keyId（公钥 SPKI DER sha256 前 16 hex，供密钥轮换识别）
 * @param publicKeyPem PEM 公钥
 */
export function keyIdOf(publicKeyPem: string): string {
  const der = createPublicKey(publicKeyPem).export({ type: 'spki', format: 'der' });
  return createHash('sha256').update(der).digest('hex').slice(0, 16);
}

/**
 * 生成 manifest.sig 签名文件内容（ed25519 分离签名 + keyId，JSON 字节、统一 \n 结尾）
 * @param manifestBytes 清单字节
 * @param privateKeyPem 签名用 PEM 私钥
 * @param publicKeyPem 计算 keyId 用 PEM 公钥
 */
export function signManifest(
  manifestBytes: Buffer,
  privateKeyPem: string,
  publicKeyPem: string,
): Buffer {
  const signature = cryptoSign(null, manifestBytes, createPrivateKey(privateKeyPem));
  const sigFile = {
    alg: 'ed25519',
    keyId: keyIdOf(publicKeyPem),
    signature: signature.toString('base64'),
  };
  return Buffer.from(JSON.stringify(sigFile, null, 2) + '\n', 'utf8');
}

/**
 * 验签双关：① 清单签名；② 目录树与清单逐文件比对（含增删检测）
 * @param dir 发行物目录
 * @param publicKeyPem 验签公钥
 * @returns errors 为空即通过
 */
export function verifyArtifact(dir: string, publicKeyPem: string): VerifyResult {
  const errors: string[] = [];
  const manifestPath = join(dir, MANIFEST_FILE);
  const sigPath = join(dir, SIGNATURE_FILE);
  if (!existsSync(manifestPath) || !existsSync(sigPath)) {
    return { ok: false, errors: ['清单或签名文件缺失'] };
  }
  const manifestBytes = readFileSync(manifestPath);
  const sigBytes = readFileSync(sigPath);

  let sigFile: { alg?: string; signature?: string };
  try {
    sigFile = JSON.parse(sigBytes.toString('utf8')) as { alg?: string; signature?: string };
  } catch {
    return { ok: false, errors: ['签名文件解析失败'] };
  }
  if (sigFile.alg !== 'ed25519') errors.push(`算法不符: ${String(sigFile.alg)}`);
  if (
    !cryptoVerify(
      null,
      manifestBytes,
      createPublicKey(publicKeyPem),
      Buffer.from(sigFile.signature ?? '', 'base64'),
    )
  ) {
    errors.push('清单签名验证失败');
  }

  let manifest: { format?: string; files?: { path: string; sha256: string; size: number }[] };
  try {
    manifest = JSON.parse(manifestBytes.toString('utf8')) as typeof manifest;
  } catch {
    return { ok: false, errors: [...errors, '清单解析失败'] };
  }
  if (manifest.format !== MANIFEST_FORMAT) errors.push(`清单格式不符: ${String(manifest.format)}`);

  const listed = new Map((manifest.files ?? []).map((f) => [f.path, f]));
  const actual = listFiles(dir, new Set([MANIFEST_FILE, SIGNATURE_FILE]));
  const actualSet = new Set(actual.map((a) => a.rel));

  for (const { full, rel } of actual) {
    const entry = listed.get(rel);
    if (!entry) {
      errors.push(`未登记文件: ${rel}`);
      continue;
    }
    const buf = readFileSync(full);
    const sha = createHash('sha256').update(buf).digest('hex');
    if (sha !== entry.sha256) errors.push(`内容被篡改: ${rel}`);
    else if (buf.length !== entry.size) errors.push(`大小不符: ${rel}`);
  }
  for (const path of listed.keys()) {
    if (!actualSet.has(path)) errors.push(`清单文件缺失: ${path}`);
  }
  return { ok: errors.length === 0, errors };
}

/**
 * 登记侧便捷函数：生成 manifest+sig 落盘
 * @param dir 发行物目录
 * @param meta 制品标识与版本
 * @param privateKeyPem 签名用 PEM 私钥
 * @param publicKeyPem 计算 keyId 用 PEM 公钥
 */
export function writeArtifactCrypto(
  dir: string,
  meta: ManifestMeta,
  privateKeyPem: string,
  publicKeyPem: string,
): void {
  const manifestBytes = generateManifest(dir, meta);
  writeFileSync(join(dir, MANIFEST_FILE), manifestBytes);
  writeFileSync(
    join(dir, SIGNATURE_FILE),
    signManifest(manifestBytes, privateKeyPem, publicKeyPem),
  );
}
