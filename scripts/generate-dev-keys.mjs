// 生成开发用 ed25519 签名密钥对（产物在 keys/，不入库；已存在则跳过，防误覆盖）
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const keysDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'keys');
const privateKeyPath = join(keysDir, 'dev-signing.pem');
const publicKeyPath = join(keysDir, 'dev-signing.pub.pem');

if (existsSync(privateKeyPath)) {
  console.log(`密钥已存在，跳过：${privateKeyPath}`);
  process.exit(0);
}

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
mkdirSync(keysDir, { recursive: true });
writeFileSync(privateKeyPath, privateKey.export({ type: 'pkcs8', format: 'pem' }));
writeFileSync(publicKeyPath, publicKey.export({ type: 'spki', format: 'pem' }));
console.log(`已生成：\n  私钥 ${privateKeyPath}\n  公钥 ${publicKeyPath}`);
