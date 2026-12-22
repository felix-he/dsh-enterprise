/**
 * @file 生产容器入口
 * @desc 用 POSTGRES_PASSWORD 拼数据库连接串（已有 DATABASE_URL 则不改），
 *   迁移、按用户名补管理员，再以前台方式跑服务。SIGTERM 转给服务进程。
 * @author felix-he
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const serverDir = fileURLToPath(new URL('../packages/server/', import.meta.url));

if (!process.env.DATABASE_URL) {
  const password = process.env.POSTGRES_PASSWORD ?? '';
  if (!password) {
    console.error('缺少 POSTGRES_PASSWORD');
    process.exit(1);
  }
  const url = new URL('postgres://postgres:5432/dsh_enterprise');
  url.username = 'dsh';
  url.password = password;
  url.hostname = 'postgres';
  process.env.DATABASE_URL = url.href;
}

/**
 * @param {string} script 相对 packages/server 的编译结果
 * @returns {Promise<void>}
 */
function run(script) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script], {
      cwd: serverDir,
      stdio: 'inherit',
      env: process.env,
    });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${script} 退出码 ${code}`));
    });
  });
}

await run('dist/db/migrate-cli.js');
await run('dist/db/seed.js');

const server = spawn(process.execPath, ['dist/index.js'], {
  cwd: serverDir,
  stdio: 'inherit',
  env: process.env,
});
let stopping = false;
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    stopping = true;
    server.kill(signal);
  });
}
server.on('exit', (code) => {
  process.exit(stopping ? 0 : (code ?? 1));
});
