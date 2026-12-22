/**
 * @file 企业插件客户端构建命令
 * @desc pnpm plugins:build。只执行带 scripts/build.mjs 的插件。
 * @author felix-he
 */
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runClientBuilds } from '../src/plugins/client-build.js';

const pluginsDir = join(
  fileURLToPath(new URL('../../..', import.meta.url)),
  'packages',
  'enterprise-plugins',
);
const result = runClientBuilds(pluginsDir);
if (!result.ok) {
  console.error(`客户端构建失败：${result.name}`);
  process.exit(result.status);
}
console.log(result.names.length > 0 ? `已构建：${result.names.join('、')}` : '没有需要构建的插件');
