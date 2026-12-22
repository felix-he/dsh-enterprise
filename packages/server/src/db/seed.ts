/**
 * @file 管理员种子脚本
 * @desc 幂等创建管理员：读 ADMIN_USERNAME / ADMIN_PASSWORD，缺失即报错退出；已存在则跳过。
 * @author felix-he
 */
import '../env.js';
import { eq } from 'drizzle-orm';
import { uuidv7 } from '@dsh-enterprise/shared';
import { db } from './index.js';
import { accounts } from './schema.js';
import { hashPassword } from '../auth/password.js';

const username = process.env.ADMIN_USERNAME;
const password = process.env.ADMIN_PASSWORD;
if (!username || !password) {
  console.error('缺少 ADMIN_USERNAME / ADMIN_PASSWORD 环境变量');
  process.exit(1);
}

const existing = await db
  .select({ id: accounts.id })
  .from(accounts)
  .where(eq(accounts.username, username));

if (existing.length > 0) {
  console.log(`管理员已存在，跳过：${username}`);
} else {
  await db.insert(accounts).values({
    id: uuidv7(),
    username,
    passwordHash: hashPassword(password),
    displayName: '管理员',
    role: 'admin',
  });
  console.log(`管理员已创建：${username}`);
}
process.exit(0);
