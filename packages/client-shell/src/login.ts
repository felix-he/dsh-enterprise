/**
 * @file dsh-ent login 命令
 * @desc 企业认证登录——参数通道（-u/-p，自动化友好）优先，TTY 交互回退；
 *   authenticate 为可编程核心（启动器 GUI 复用），cmdLogin 仅是 CLI 包装——行为/文案不变。
 * @author felix-he
 */
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { login } from './api.js';
import { HOME_DIR, loadConfig, loadSession, saveSession, type ShellConfig } from './config.js';
import { removeCredentialRef } from './start.js';

/**
 * 登录 + 登录态持久（token 落 shell 配置目录 session.json，可撤销语义唯一出口）
 * GUI 启动器与 CLI 共用本函数 = 登录态持久形态/语义天然一致（启动器复用约束）
 * @param cfg 壳配置
 * @param username 用户名
 * @param password 密码
 * @returns 登录会话的过期时间
 */
export async function authenticate(
  cfg: ShellConfig,
  username: string,
  password: string,
): Promise<{ expiresAt: string }> {
  const { token, expiresAt } = await login(cfg, username, password);
  // 身份切换清键（先于写新 session——判定依据是旧 session 的 username）：home 凭据文件为机器级
  // 作用域，上一账号换发的 ENTERPRISE_KB / ENTERPRISE_SUBMIT / ENTERPRISE_EXTENSION_SUBMIT 不得跨账号存活——插件按文件键取
  // 凭据，服务端即按旧账号实时授权（跨账号提权）。未知身份（旧格式 session 无 username、或无
  // 已存 session）同样视为切换：残留键无法证明归属当前账号，宁清勿留（后续 sync / start 换发自愈）。
  // 路径来源与 sync / start 注入一致（HOME_DIR 下 .credentials.yaml）。
  if (loadSession()?.username !== username) {
    const credPath = join(HOME_DIR, '.credentials.yaml');
    removeCredentialRef(credPath, 'ENTERPRISE_KB');
    removeCredentialRef(credPath, 'ENTERPRISE_SUBMIT');
    removeCredentialRef(credPath, 'ENTERPRISE_EXTENSION_SUBMIT');
  }
  saveSession({ token, expiresAt, username });
  return { expiresAt };
}

/**
 * CLI 登录入口：参数缺失时 TTY 交互补齐，失败打印并退出
 * @param options 命令行传入的凭据（均可省略，省略则交互输入）
 */
export async function cmdLogin(options: { username?: string; password?: string }): Promise<void> {
  const cfg = loadConfig();
  let username = options.username;
  let password = options.password;
  if (!username || !password) {
    // 交互回退（仅适合 TTY；管道场景 EOF 时序问题见下）
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
      username = username ?? (await rl.question('用户名：'));
      password = password ?? (await rl.question('密码：'));
    } finally {
      rl.close();
    }
  }
  username = username?.trim();
  password = password?.trim();
  if (!username || !password) {
    console.error('用户名与密码不能为空（或使用 dsh-ent login -u <用户名> -p <密码>）。');
    process.exit(1);
  }
  try {
    const { expiresAt } = await authenticate(cfg, username, password);
    console.log(`登录成功（有效期至 ${new Date(expiresAt).toLocaleString()}）。`);
  } catch (err) {
    console.error(`登录失败：${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
