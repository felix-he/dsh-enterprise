/**
 * @file 把已构建插件写入开发企业 home
 * @desc pnpm plugins:dev-home。先构建客户端包，再覆盖 home 里已有的 enterprise/plugins 目录。不登记、不同步。
 * @author felix-he
 */
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runClientBuilds } from '../src/plugins/client-build.js';
import {
  DEV_HOME_NEXT_STEP,
  enterpriseHomeDir,
  installBuiltPlugins,
  missingPluginMessage,
} from '../src/plugins/dev-home.js';

const pluginsDir = join(
  fileURLToPath(new URL('../../..', import.meta.url)),
  'packages',
  'enterprise-plugins',
);
const built = runClientBuilds(pluginsDir);
if (!built.ok) {
  console.error(`客户端构建失败：${built.name}`);
  process.exit(built.status);
}

const homeDir = enterpriseHomeDir();
const installed = installBuiltPlugins(pluginsDir, homeDir, built.names);
if (!installed.ok) {
  console.error(missingPluginMessage(installed.missing));
  process.exit(1);
}
console.log(DEV_HOME_NEXT_STEP);
