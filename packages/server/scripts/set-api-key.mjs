// 运维：更新控制面官方 DeepSeek 密钥（admin 登录 → PUT model-profile，密钥经环境变量注入不落脚本）
// 用法：$env:DSH_API_KEY='sk-...'; pnpm --filter @dsh-enterprise/server exec node scripts/set-api-key.mjs
import { readFileSync } from 'node:fs';

const env = Object.fromEntries(
  readFileSync(new URL('../../../.env', import.meta.url), 'utf8')
    .split(/\r?\n/)
    .filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
);

const apiKey = process.env.DSH_API_KEY;
if (!apiKey || !/^sk-[A-Za-z0-9]+$/.test(apiKey)) {
  console.error('缺少或非法 DSH_API_KEY（形如 sk-...，经环境变量传入）');
  process.exit(1);
}

const base = `http://127.0.0.1:${env.SERVER_PORT ?? 3000}`;
const login = await fetch(`${base}/api/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ username: env.ADMIN_USERNAME, password: env.ADMIN_PASSWORD }),
});
if (!login.ok) {
  console.error(`admin 登录失败（${login.status}）`);
  process.exit(1);
}
const { token } = await login.json();

const put = await fetch(`${base}/api/admin/model-profile/deepseek-api-key`, {
  method: 'PUT',
  headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
  body: JSON.stringify({ deepseekApiKey: apiKey }),
});
if (!put.ok) {
  console.error(`更新失败（${put.status}）：${(await put.json()).error ?? '未知错误'}`);
  process.exit(1);
}
// 回显只含前缀与长度，不回显完整密钥
console.log(`api-key 已更新：${apiKey.slice(0, 6)}…（长度 ${apiKey.length}）`);
