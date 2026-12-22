// 清单与签名测试（篡改三例全拒 + 确定性 + 格式自检）
import { createHash, generateKeyPairSync } from 'node:crypto';
import { readFileSync, mkdirSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  generateManifest,
  keyIdOf,
  verifyArtifact,
  writeArtifactCrypto,
} from '../../src/artifact/manifest.js';

// 测试用 ed25519 密钥对：不依赖本机 keys/（该目录不入库）
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const priv = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const pub = publicKey.export({ type: 'spki', format: 'pem' }).toString();

const cleanups: string[] = [];
afterEach(async () => {
  for (const dir of cleanups.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const mkWork = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'manifest-test-'));
  cleanups.push(dir);
  mkdirSync(join(dir, 'profiles', 'web'), { recursive: true });
  writeFileSync(join(dir, 'profiles', 'web', 'cordis.patch.yml'), '# header\n[]\n', 'utf8');
  writeFileSync(join(dir, 'profiles', 'web', 'package.json'), '{"name":"x"}\n', 'utf8');
  return dir;
};

const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex').slice(0, 12);
const meta = { artifactId: 'ent-distro', artifactVersion: '0.1.0' };

describe('manifest + signature', () => {
  it('T1 生成 + 验签通过', async () => {
    const work = await mkWork();
    writeArtifactCrypto(work, meta, priv, pub);
    expect(verifyArtifact(work, pub).ok).toBe(true);
  });

  it('T2 清单确定性（同目录两次生成字节一致）', async () => {
    const work = await mkWork();
    expect(sha(generateManifest(work, meta))).toBe(sha(generateManifest(work, meta)));
  });

  it('T3 篡改文件内容被拒且指认路径', async () => {
    const work = await mkWork();
    writeArtifactCrypto(work, meta, priv, pub);
    appendFileSync(join(work, 'profiles', 'web', 'cordis.patch.yml'), '- id: injected\n');
    const v = verifyArtifact(work, pub);
    expect(v.ok).toBe(false);
    expect(v.errors.some((e) => e.includes('cordis.patch.yml'))).toBe(true);
  });

  it('T4 篡改清单被拒（签名失效）', async () => {
    const work = await mkWork();
    writeArtifactCrypto(work, meta, priv, pub);
    const m = readFileSync(join(work, 'manifest.json'), 'utf8');
    writeFileSync(
      join(work, 'manifest.json'),
      m.replace('"artifactVersion": "0.1.0"', '"artifactVersion": "9.9.9"'),
    );
    const v = verifyArtifact(work, pub);
    expect(v.ok).toBe(false);
    expect(v.errors).toContain('清单签名验证失败');
  });

  it('T5 未登记文件（夹带）被拒', async () => {
    const work = await mkWork();
    writeArtifactCrypto(work, meta, priv, pub);
    writeFileSync(join(work, 'smuggled.txt'), 'x');
    const v = verifyArtifact(work, pub);
    expect(v.ok).toBe(false);
    expect(v.errors.some((e) => e.includes('smuggled.txt'))).toBe(true);
  });

  it('T6 已登记文件缺失被拒', async () => {
    const work = await mkWork();
    writeArtifactCrypto(work, meta, priv, pub);
    rmSync(join(work, 'profiles', 'web', 'package.json'));
    const v = verifyArtifact(work, pub);
    expect(v.ok).toBe(false);
    expect(v.errors.some((e) => e.includes('package.json'))).toBe(true);
  });

  it('T7 清单字段齐备 + keyId 稳定 + 路径 POSIX 化', async () => {
    const work = await mkWork();
    writeArtifactCrypto(work, meta, priv, pub);
    const manifest = JSON.parse(readFileSync(join(work, 'manifest.json'), 'utf8'));
    expect(manifest.format).toBe('dsh-enterprise-manifest');
    expect(manifest.specVersion).toBe(1);
    expect(manifest.fileCount).toBe(manifest.files.length);
    expect(manifest.files.every((f: { path: string }) => !f.path.includes('\\'))).toBe(true);
    expect(keyIdOf(pub)).toBe(keyIdOf(pub));
    expect(keyIdOf(pub)).toHaveLength(16);
  });
});
