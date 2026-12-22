/**
 * @file 装配包登记核心
 * @desc 从 POST /api/artifacts 抽出的登记核心（原步骤 3-6，逐字沿用）：build-manifest 对齐校验 →
 *   签名（server 持私钥）→ manifestSha256 → 幂等三查 → 落盘 moveDir + packTar + 入库（失败反向清理）。
 *   纯结果函数不碰 reply，供上传路由与「一键登记适配装配包」admin 端点复用；签名密钥定义随迁本模块。
 * @author felix-he
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { and, eq } from 'drizzle-orm';
import { moveDir, packTar, writeArtifactCrypto, uuidv7 } from '@dsh-enterprise/shared';
import { db } from '../db/index.js';
import { artifacts } from '../db/schema.js';
import { dataDir } from '../presets/bundle-store.js';

// 签名密钥：私钥 env 配置（独立于母机），公钥 = 同名 .pub.pem 约定；相对路径锚定仓库根
const repoRoot = fileURLToPath(new URL('../../../..', import.meta.url));
const privateKeyPath = process.env.SIGNING_KEY_PATH
  ? resolve(repoRoot, process.env.SIGNING_KEY_PATH)
  : join(repoRoot, 'keys', 'dev-signing.pem');
const publicKeyPath = privateKeyPath.endsWith('.pem')
  ? `${privateKeyPath.slice(0, -4)}.pub.pem`
  : `${privateKeyPath}.pub.pem`;

// 当前验签公钥（entitlement 下发，客户端合并信任集）；artifacts/routes.ts 再导出，presets 路由既有导入路径不变
export const signingPublicKey: string = readFileSync(publicKeyPath, 'utf8');

const sha256File = (path: string): string =>
  createHash('sha256').update(readFileSync(path)).digest('hex');

/** 登记结果（registerArtifactDir 返回值；路由层映射状态码与文案） */
export type ArtifactRegisterOutcome =
  | { kind: 'registered'; manifestSha256: string }
  | { kind: 'idempotent'; manifestSha256: string }
  | { kind: 'bad-manifest' } // 缺少 build-manifest.json（须由官方构建器产出）
  | { kind: 'meta-mismatch' } // build-manifest 与上报 meta 不一致
  | { kind: 'conflict' }; // 该版本已登记且内容不同（manifestSha256 不一致）

/**
 * 装配包目录登记核心（POST /api/artifacts 原步骤 3-6 逐字沿用）：
 * 构建元数据对齐校验 → 签名 → manifestSha256 → 幂等三查 → 落盘 + 入库
 * @param stagedDir 待登记装配包目录（成功登记后已被 moveDir 至存储目录，调用方无须再清理）
 * @param meta 上报元数据（artifactId 与 version）
 * @returns 登记结果（registered / idempotent / bad-manifest / meta-mismatch / conflict）
 */
export async function registerArtifactDir(
  stagedDir: string,
  meta: { artifactId: string; version: string },
): Promise<ArtifactRegisterOutcome> {
  const { artifactId, version } = meta;

  // 3. 构建元数据对齐校验（防伪造上传：产物必须由官方构建器产出）
  let buildManifest: { artifactId?: string; version?: string } = {};
  try {
    buildManifest = JSON.parse(
      readFileSync(join(stagedDir, 'build-manifest.json'), 'utf8'),
    ) as typeof buildManifest;
  } catch {
    return { kind: 'bad-manifest' };
  }
  if (buildManifest.artifactId !== artifactId || buildManifest.version !== version) {
    return { kind: 'meta-mismatch' };
  }

  // 4. 签名（server 持私钥）→ manifestSha256（= manifest.json 文件内容 hash，客户端 pin 同口径）
  const priv = readFileSync(privateKeyPath, 'utf8');
  const pub = readFileSync(publicKeyPath, 'utf8');
  writeArtifactCrypto(stagedDir, { artifactId, artifactVersion: version }, priv, pub);
  const manifestSha256 = sha256File(join(stagedDir, 'manifest.json'));

  // 5. 幂等三查：同 (artifactId, version)——同 manifestSha256 放行，异 conflict
  const existing = await db
    .select({ manifestSha256: artifacts.manifestSha256 })
    .from(artifacts)
    .where(and(eq(artifacts.artifactId, artifactId), eq(artifacts.version, version)))
    .limit(1);
  const prior = existing[0];
  if (prior && prior.manifestSha256 === manifestSha256) {
    return { kind: 'idempotent', manifestSha256 };
  }
  if (prior) {
    return { kind: 'conflict' };
  }

  // 6. 存储：目录（含 manifest/sig）+ 下载用 tar；登记失败反向清理（幂等三查）
  const storeDir = join(dataDir(), 'artifacts', artifactId, version);
  const tarStorePath = join(dataDir(), 'artifacts', artifactId, `${version}.tar`);
  await rm(storeDir, { recursive: true, force: true });
  await mkdir(join(dataDir(), 'artifacts', artifactId), { recursive: true });
  await moveDir(stagedDir, storeDir);
  try {
    await packTar(storeDir, tarStorePath);
    await db.insert(artifacts).values({
      id: uuidv7(),
      artifactId,
      version,
      manifestSha256,
      bundlePath: `artifacts/${artifactId}/${version}.tar`, // 相对 DATA_DIR
    });
  } catch (err) {
    await rm(storeDir, { recursive: true, force: true });
    await rm(tarStorePath, { force: true });
    throw err;
  }

  return { kind: 'registered', manifestSha256 };
}
