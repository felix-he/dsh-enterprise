// 装配机构建入口：纯净构建 → 红线扫描 → tar → 上传登记
// 用法：pnpm --filter @dsh-enterprise/server exec tsx scripts/build-artifact.ts
// 环境变量：MACHINE_TOKEN、ARTIFACT_VERSION、ENTERPRISE_SERVER_URL；可选 --desktop-runtime-json <path>
import { existsSync, readFileSync } from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildArtifact,
  packTar,
  resolveTrimPlaceholders,
  scanRedline,
  type TrimProfile,
} from '@dsh-enterprise/shared';
import '../src/env.js';
import { PACK_ARTIFACT_ID } from '../src/artifacts/pack-version.js';

const enterpriseUrl = process.env.ENTERPRISE_SERVER_URL?.trim();
if (!enterpriseUrl) {
  console.error('缺少 ENTERPRISE_SERVER_URL（员工机器可达的企业 server 外部地址）');
  process.exit(1);
}
const serverUrl = enterpriseUrl.replace(/\/+$/, '');

const machineToken = process.env.MACHINE_TOKEN;
const artifactId = PACK_ARTIFACT_ID;
const version = process.env.ARTIFACT_VERSION;
if (!machineToken || !version) {
  console.error('缺少 MACHINE_TOKEN / ARTIFACT_VERSION 环境变量（见 .env.example）');
  process.exit(1);
}

let desktopVersion: string | undefined;
const runtimeArg = process.argv.indexOf('--desktop-runtime-json');
if (runtimeArg !== -1) {
  const runtimeJson = process.argv[runtimeArg + 1];
  if (!runtimeJson) {
    console.error('--desktop-runtime-json 需要文件路径');
    process.exit(1);
  }
  desktopVersion = (JSON.parse(readFileSync(runtimeJson, 'utf8')) as { desktopVersion?: string })
    .desktopVersion;
  if (!desktopVersion) {
    console.error(`无法从 ${runtimeJson} 读取 desktopVersion`);
    process.exit(1);
  }
}

const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));
const rawTrim = JSON.parse(
  readFileSync(join(repoRoot, 'packages', 'server', 'config', 'trim-profile.json'), 'utf8'),
) as TrimProfile;
// 构建期占位符解析：${SERVER_URL} → 遥测端点等部署参数随构建固化进发行物
const trim = resolveTrimPlaceholders(rawTrim, { SERVER_URL: serverUrl });

// 1. 纯净构建（含企业插件集装配：ui-brand 等随发行物携带，patch 块构建期内嵌）
const outDir = mkdtempSync(join(tmpdir(), 'ent-build-'));
try {
  const pluginsDir = join(repoRoot, 'packages', 'enterprise-plugins');
  if (!existsSync(join(pluginsDir, 'ui-brand', 'package.json'))) {
    console.error(`企业插件缺失：${pluginsDir}\\ui-brand（发行物必须携带品牌插件）`);
    process.exit(1);
  }
  buildArtifact(outDir, trim, { artifactId, version, desktopVersion }, { pluginsDir });

  // 2. 红线扫描（零命中否则终止）
  const violations = scanRedline(outDir);
  if (violations.length > 0) {
    console.error(`红线扫描命中 ${violations.length} 项，构建终止：`);
    for (const v of violations) console.error(`  [${v.rule}] ${v.path}`);
    process.exit(1);
  }
  console.log('红线扫描：零命中');

  // 3. 打包
  const tarPath = `${outDir}.tar`;
  await packTar(outDir, tarPath);

  // 4. 上传登记
  const form = new FormData();
  form.append(
    'meta',
    JSON.stringify({ artifactId, version, desktopVersion: desktopVersion ?? null }),
  );
  form.append('bundle', new Blob([readFileSync(tarPath)]), `${artifactId}-${version}.tar`);
  const res = await fetch(`${serverUrl}/api/artifacts`, {
    method: 'POST',
    headers: { 'x-machine-token': machineToken },
    body: form,
  });
  const body = (await res.json()) as {
    error?: string;
    manifestSha256?: string;
    idempotent?: boolean;
  };
  if (!res.ok) {
    console.error(`登记失败（${res.status}）：${body.error ?? '未知错误'}`);
    process.exit(1);
  }
  console.log(
    `登记成功：${artifactId}@${version} manifestSha256=${body.manifestSha256}${body.idempotent ? '（幂等放行）' : ''}`,
  );
} finally {
  rmSync(outDir, { recursive: true, force: true });
  rmSync(`${outDir}.tar`, { force: true });
}
