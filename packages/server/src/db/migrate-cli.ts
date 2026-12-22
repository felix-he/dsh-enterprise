/**
 * @file 容器迁移入口
 * @desc 生产镜像用 node 执行编译结果。成功后退出，避免连接池拖住进程。
 * @author felix-he
 */
import { applyMigrations } from './apply-migrations.js';

try {
  await applyMigrations();
  console.log('migrations applied');
} catch (err) {
  console.error(err);
  process.exit(1);
}
process.exit(0);
