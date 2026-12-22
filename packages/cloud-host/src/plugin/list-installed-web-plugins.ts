/**
 * @file 列举云 home web profile 已装插件名与版本
 * @desc 只读 profiles/web/node_modules；不含技能与会话目录。
 * @author felix-he
 */
import { listInstalledWebPluginPackageNames } from '../egress/list-web-plugins.js';
import { readWebPluginVersion } from './read-web-plugin-version.js';

/** 已装市场插件的一条只读视图 */
export interface CloudHomeInstalledPlugin {
  name: string;
  version: string | null;
}

/** 监督进程插件列表响应 */
export interface CloudHomeInstalledPluginsView {
  plugins: CloudHomeInstalledPlugin[];
}

/**
 * 按 home 宿主目录列出已装 web 插件包名与 package.json version
 */
export function listInstalledWebPlugins(homeHostPath: string): CloudHomeInstalledPluginsView {
  const plugins = listInstalledWebPluginPackageNames(homeHostPath).map((name) => ({
    name,
    version: readWebPluginVersion(homeHostPath, name),
  }));
  return { plugins };
}
