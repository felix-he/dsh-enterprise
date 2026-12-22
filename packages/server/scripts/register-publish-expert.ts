// 发布专家（enterprise-publish）一次性登记：打包 enterprise-plugins 源（开发面形态，含路径改写）
// → 机器 token 通道上传 draft → 打印治理端发布指引。
// 幂等：同版本同内容重复执行 → idempotent 放行；升级时递增 bundle package.json 的 version。
// 用法：pnpm register:publish-expert（需 .env 提供数据库连接与 ADMIN_USERNAME/ADMIN_PASSWORD）
import '../src/env.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { db } from '../src/db/index.js';
import { machines } from '../src/db/schema.js';
import { buildApp } from '../src/app.js';
// 打包器与插件同源（enterprise-publish/lib/pack.js 自包含实现——打包映射契约单一实现点）
import { packBundle } from '../../enterprise-plugins/enterprise-publish/lib/pack.js';

const BUNDLE_DIR = join(
  import.meta.dirname,
  '..',
  '..',
  'enterprise-plugins',
  'enterprise-publish',
);
const PRESET_ID = 'enterprise-publish';
const MACHINE_NAME = 'publish-expert-registrar';

const adminUsername = process.env.ADMIN_USERNAME;
const adminPassword = process.env.ADMIN_PASSWORD;
if (!adminUsername || !adminPassword) {
  console.error('缺少 ADMIN_USERNAME / ADMIN_PASSWORD 环境变量（用于创建一次性登记机器凭据）。');
  process.exit(1);
}

const pkg = JSON.parse(readFileSync(join(BUNDLE_DIR, 'package.json'), 'utf8')) as {
  version: string;
};
const version = pkg.version;

const app = await buildApp();
try {
  const login = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username: adminUsername, password: adminPassword },
  });
  if (login.statusCode !== 200) throw new Error(`管理员登录失败（HTTP ${login.statusCode}）`);
  const auth = { authorization: `Bearer ${login.json().token as string}` };

  const mk = await app.inject({
    method: 'POST',
    url: '/api/machines',
    headers: auth,
    payload: { name: MACHINE_NAME },
  });
  if (mk.statusCode !== 200) throw new Error(`创建登记机器失败（HTTP ${mk.statusCode}）`);
  const machineToken = mk.json().token as string;

  // 打包：契约校验 + 排除清单 + customSkillDirs 改写（preset-bundles → enterprise/presets 形态）
  const packed = packBundle(BUNDLE_DIR, PRESET_ID);
  console.log(
    `打包完成：${packed.fileCount} 个文件，${(packed.tarBuffer.length / 1024).toFixed(1)} KiB，sha256=${packed.sha256}`,
  );

  // multipart 必须以 Buffer 拼装（字符串 payload 经 UTF-8 编码会破坏二进制——verify:artifact-sync 实证）
  const boundary = '---------------------------reg';
  const form = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="version"\r\n\r\n${version}\r\n` +
        `--${boundary}\r\nContent-Disposition: form-data; name="patchYaml"\r\n\r\n`,
      'utf8',
    ),
    Buffer.from(packed.patchYaml, 'utf8'),
    Buffer.from(
      `\r\n--${boundary}\r\nContent-Disposition: form-data; name="bundle"; filename="${PRESET_ID}-${version}.tar"\r\n` +
        'Content-Type: application/octet-stream\r\n\r\n',
      'utf8',
    ),
    packed.tarBuffer,
    Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'),
  ]);

  const upload = await app.inject({
    method: 'POST',
    url: `/api/presets/${PRESET_ID}/versions`,
    headers: {
      'x-machine-token': machineToken,
      'content-type': `multipart/form-data; boundary=${boundary}`,
    },
    payload: form,
  });
  if (upload.statusCode !== 200) {
    throw new Error(`上传登记失败（HTTP ${upload.statusCode}）：${upload.body}`);
  }
  const body = upload.json() as { idempotent?: boolean; sha256?: string };
  console.log(
    body.idempotent
      ? `已登记（幂等放行）：${PRESET_ID}@${version}（同版本同内容此前已登记，状态不变）`
      : `已登记 draft：${PRESET_ID}@${version}（sha256=${body.sha256 ?? packed.sha256}）`,
  );
  console.log(
    '\n后续（治理端操作，非本脚本职责）：\n' +
      `  1. 治理端「专家管理」页发布该版本（或 POST /api/presets/${PRESET_ID}/versions/${version}/publish）\n` +
      '  2. 用户端 dsh-ent sync 后，发布专家经 entitlement 通道全员物化（roster 可选「发布专家」）',
  );
} finally {
  // 一次性机器凭据收尾（登记产物 draft 版本保留——这是本脚本的交付物）
  try {
    await db.delete(machines).where(eq(machines.name, MACHINE_NAME));
  } catch {
    console.error(`注意：登记机器清理失败，可手工删除 machines 中 name=${MACHINE_NAME} 行。`);
  }
  await app.close();
}
