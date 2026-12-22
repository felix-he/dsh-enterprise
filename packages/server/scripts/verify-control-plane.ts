/**
 * @file 控制面验收：登录、机器登记、专家上报、权益清单、会话撤销
 * @desc 连真实 PG 与 Fastify inject，不监听端口。发布状态由脚本直接写入，不走发布接口。结束时清理自建行。pnpm verify:control-plane
 * @author felix-he
 */
import '../src/env.js';
import { and, eq } from 'drizzle-orm';
import { rm } from 'node:fs/promises';
import { db } from '../src/db/index.js';
import { machines, presetVersions, presets } from '../src/db/schema.js';
import { buildApp } from '../src/app.js';
import { bundleAbsPath } from '../src/presets/bundle-store.js';

const results: string[] = [];
const check = (name: string, cond: boolean) => {
  results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}`);
  if (!cond) process.exitCode = 1;
};

const TEST_PRESET = 'verify-control-plane-preset';
const adminUsername = process.env.ADMIN_USERNAME!;
const adminPassword = process.env.ADMIN_PASSWORD!;

const app = await buildApp();
try {
  // A. 鉴权
  const badLogin = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: adminUsername, password: 'wrong' } });
  check('A1 错误密码 401', badLogin.statusCode === 401);

  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: adminUsername, password: adminPassword } });
  check('A2 登录 200', login.statusCode === 200);
  const { token } = login.json();

  const meNoAuth = await app.inject({ method: 'GET', url: '/api/auth/me' });
  check('A3 无 token 401', meNoAuth.statusCode === 401);

  const me = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { authorization: `Bearer ${token}` } });
  check('A4 me 200 且角色 admin', me.statusCode === 200 && me.json().role === 'admin');

  // B. 母机注册
  const mk = await app.inject({ method: 'POST', url: '/api/machines', headers: { authorization: `Bearer ${token}` }, payload: { name: 'verify-machine' } });
  check('B1 建机器 200 且发 token', mk.statusCode === 200 && typeof mk.json().token === 'string');
  const machineToken = mk.json().token;

  const mkNoAuth = await app.inject({ method: 'POST', url: '/api/machines', payload: { name: 'x' } });
  check('B2 无鉴权建机器 401', mkNoAuth.statusCode === 401);

  // C. preset 上报（multipart）
  const tarBytes = Buffer.from('fake tar for phase1 verification');
  const form = (body: Buffer) =>
    `-----------------------------b\r\nContent-Disposition: form-data; name="version"\r\n\r\n1.0.0\r\n-----------------------------b\r\nContent-Disposition: form-data; name="patchYaml"\r\n\r\n- id: verify\r\n-----------------------------b\r\nContent-Disposition: form-data; name="bundle"; filename="b.tar"\r\nContent-Type: application/octet-stream\r\n\r\n${body.toString('binary')}\r\n-----------------------------b--\r\n`;

  const upload = await app.inject({
    method: 'POST',
    url: `/api/presets/${TEST_PRESET}/versions`,
    headers: { 'x-machine-token': machineToken, 'content-type': 'multipart/form-data; boundary=---------------------------b' },
    payload: form(tarBytes),
  });
  check('C1 上报 200 且返回 sha256', upload.statusCode === 200 && /^[0-9a-f]{64}$/.test(upload.json().sha256));

  const reupload = await app.inject({
    method: 'POST',
    url: `/api/presets/${TEST_PRESET}/versions`,
    headers: { 'x-machine-token': machineToken, 'content-type': 'multipart/form-data; boundary=---------------------------b' },
    payload: form(tarBytes),
  });
  check('C2 同内容重报幂等放行', reupload.statusCode === 200 && reupload.json().idempotent === true);

  const conflict = await app.inject({
    method: 'POST',
    url: `/api/presets/${TEST_PRESET}/versions`,
    headers: { 'x-machine-token': machineToken, 'content-type': 'multipart/form-data; boundary=---------------------------b' },
    payload: form(Buffer.from('different content')),
  });
  check('C3 异内容同版本 409', conflict.statusCode === 409);

  const badUpload = await app.inject({
    method: 'POST',
    url: `/api/presets/${TEST_PRESET}/versions`,
    headers: { 'x-machine-token': 'invalid-token' },
    payload: '',
  });
  check('C4 错误机器 token 401', badUpload.statusCode === 401);

  // D. 查询面
  const list = await app.inject({ method: 'GET', url: '/api/presets', headers: { authorization: `Bearer ${token}` } });
  const listed = list.json().presets.find((p: { presetId: string }) => p.presetId === TEST_PRESET);
  check('D1 preset 入库可查询', list.statusCode === 200 && listed?.versions.some((v: { version: string }) => v.version === '1.0.0'));

  // E. entitlement（模拟发布动作：SQL 置 published）
  await db.update(presets).set({ status: 'published' }).where(eq(presets.presetId, TEST_PRESET));
  await db.update(presetVersions).set({ status: 'published' }).where(eq(presetVersions.presetId, TEST_PRESET));

  const ent = await app.inject({ method: 'GET', url: '/api/entitlement', headers: { authorization: `Bearer ${token}` } });
  const e = ent.json();
  const entry = e.presets.find((p: { presetId: string }) => p.presetId === TEST_PRESET);
  check('E1 entitlement 结构符合权益清单协议',
    e.format === 'dsh-enterprise-entitlement' && e.specVersion === 1 &&
    entry?.blockId === `preset:${TEST_PRESET}@1.0.0` && entry?.patch === '- id: verify' &&
    entry?.bundle?.sha256 === upload.json().sha256 && entry?.bundle?.format === 'tar');

  // F. 会话撤销
  const logout = await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { authorization: `Bearer ${token}` } });
  const meAfter = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { authorization: `Bearer ${token}` } });
  check('F1 logout 后旧 token 401', logout.statusCode === 200 && meAfter.statusCode === 401);
} finally {
  // 测试数据清理（幂等三查：不留残留）
  const versions = await db
    .select({ bundlePath: presetVersions.bundlePath })
    .from(presetVersions)
    .where(and(eq(presetVersions.presetId, TEST_PRESET)))
    .catch(() => []);
  for (const v of versions) await rm(bundleAbsPath(v.bundlePath), { force: true }).catch(() => undefined);
  await db.delete(presetVersions).where(eq(presetVersions.presetId, TEST_PRESET)).catch(() => undefined);
  await db.delete(presets).where(eq(presets.presetId, TEST_PRESET)).catch(() => undefined);
  await db.delete(machines).where(eq(machines.name, 'verify-machine')).catch(() => undefined);
  await app.close();
}

console.log(results.join('\n'));
console.log(process.exitCode ? '\n存在失败项' : '\n全部通过');
