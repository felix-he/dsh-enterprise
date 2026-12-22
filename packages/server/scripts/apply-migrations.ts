/**
 * @file 迁移命令
 * @desc 开发机直接执行时应用迁移并退出，避免连接池拖住进程。函数本体在 src/db，校验脚本从这里复用。
 * @author felix-he
 */
import { applyMigrations } from '../src/db/apply-migrations.js';

export { applyMigrations };

const invokedDirectly =
  process.argv[1] && import.meta.filename === process.argv[1].replace(/\.m?js$/, '.ts');
if (invokedDirectly) {
  try {
    await applyMigrations();
    console.log('migrations applied');
  } catch (err) {
    console.error(err);
    process.exit(1);
  }
  process.exit(0);
}
