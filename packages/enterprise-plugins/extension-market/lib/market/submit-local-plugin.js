/**
 * @file 本机插件提交域入口
 * @desc 面板「收录更新」与 plugin_submit 工具插件分支共用：凭据与服务地址校验、
 *   resolvePluginTarget、submitPlugin。错误文案与工具 execute 逐字一致。
 * @author felix-he
 */
import { readExtensionSubmitToken, readServerUrl } from './env.js';
import { formatPluginSubmitSuccess } from './format-plugin-submit-success.js';
import { resolvePluginTarget, submitPlugin } from './plugin.js';

export { formatPluginSubmitSuccess };

/**
 * 提交本机已安装插件（meta 缺省字段由域层规整；origin 等未传即省略）
 * @param {string} dshHome 企业 home
 * @param {string} name 插件包名
 * @param {object} [meta] 可选市场元数据
 * @param {string | undefined} profile desktop | web
 * @returns {Promise<
 *   | { ok: true, value: object }
 *   | { ok: false, miss: true, message: string }
 *   | { ok: false, message: string }
 * >} 提交结果、未命中（miss）或其它中文错误
 */
export async function submitLocalPlugin(dshHome, name, meta = {}, profile) {
  const plugin = resolvePluginTarget(dshHome, name, profile);
  if (plugin.ok) {
    const token = readExtensionSubmitToken();
    if (!token) {
      return {
        ok: false,
        message:
          '未配置提交凭据（ENTERPRISE_EXTENSION_SUBMIT）：请重跑 dsh-ent start 刷新提交凭据；若仍无效请联系管理员',
      };
    }
    const serverUrl = readServerUrl();
    if (!serverUrl) {
      return {
        ok: false,
        message:
          '企业服务地址未配置（~/.dsh-enterprise/config.json 缺 serverUrl），请检查企业壳安装',
      };
    }
    const result = await submitPlugin({
      serverUrl,
      token,
      mainDir: plugin.mainDir,
      siblingDirs: plugin.siblings.map((s) => s.dir),
      pkg: plugin.pkg,
      meta,
    });
    if (!result.ok) return { ok: false, message: result.message };
    return { ok: true, value: result.value };
  }
  if (!plugin.miss) return { ok: false, message: plugin.reason };
  return { ok: false, miss: true, message: `未找到可提交的插件包「${name}」` };
}
