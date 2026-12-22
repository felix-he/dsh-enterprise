/**
 * @file 企业插件市场域
 * @desc 会话内工具的域逻辑门面：提交面（plugin_submit：本机技能目录与本机已安装的第三方
 *   插件包 → 企业插件市场）、消费面（plugin_market：匿名目录浏览 + 本机安装状态）与安装面
 *   （plugin_install：技能下载校验 → 清空重建落位 + 安装标记写入；插件下载源码包 →
 *   CLI 形态转换暂存 → 官方 CLI 通道安装 → 读回核验，新会话生效）。
 *   工具壳（lib/index.js、lib/market-tool.js、lib/install-tool.js）负责参数 schema、目录/结果
 *   呈现与渲染；域实现按职能分层于 lib/market/：env（本机环境读取：凭据与服务地址）、
 *   http（服务端交互：multipart 与上传事务）、fields（字段装配公共规则）、skill（技能提交域）、
 *   plugin（插件提交域）、catalog（消费浏览域）、detail（消费详情域：匿名详情拉取 +
 *   本机状态装饰与技能碰撞预检装配）、install（统一安装域：入口分发 +
 *   技能事务）、plugin-install（插件安装事务）、dsh-cli（官方 CLI 通道执行器）、
 *   cli-tar（CLI 形态转换器）、tar-extract（市场条目 tar 读取器）。本文件只声明公共面
 *   （re-export），供工具壳、单测与 verify 脚本消费。
 * 服务端契约（packages/server/src/extensions/routes.ts，以代码为准）：
 *   提交 POST /api/extensions/submit（multipart：value 字段 type/name/origin 与可选展示/来源
 *   元数据，file 字段名固定 bundle；Authorization: Bearer <ENTERPRISE_EXTENSION_SUBMIT>）→
 *   { id, type, name, version, sha256, size, status, idempotent }——技能版本由服务端自增，
 *   客户端携带 version 即被拒绝；插件版本取 package.json（宽松 semver），多包家族随
 *   siblingPackages（JSON 数组字符串）一并提交。技能登记即发布，插件登记为 draft 待审核。
 *   浏览 GET /api/extensions（匿名，浏览与下载零凭据）→ { extensions: [...] }，各条目含最新已发布
 *   版本与 downloadUrl；本机安装状态由 catalog 域在本机读取（技能安装标记 / 插件包版本）。
 *   下载 GET /api/extensions/<id>/versions/<version>/download（匿名 tar 流）由 install 域消费。
 *   凭据纪律见 lib/market/env.js（ENTERPRISE_EXTENSION_SUBMIT 仅存该模块内存变量，不进
 *   stdout/日志/错误消息/返回值）。
 * @author felix-he
 */
export { readExtensionSubmitToken, readServerUrl } from './market/env.js';
export { buildMultipart, httpMessage } from './market/http.js';
export {
  assembleSkillSubmitFields,
  listSkillCandidates,
  parseSkillFrontmatter,
  resolveSkillDir,
  SKILL_NAME_RE,
  submitSkill,
} from './market/skill.js';
export {
  assemblePluginSubmitFields,
  listPluginCandidates,
  resolvePluginTarget,
  submitPlugin,
} from './market/plugin.js';
export {
  browseMarket,
  decorateCatalog,
  fetchCatalogRows,
  MARKER_FILE,
  filterEntries,
  readLocalPluginVersion,
  readSkillInstallMarkers,
} from './market/catalog.js';
export { describeMarketEntry, decorateEntryDetail, fetchEntryDetail } from './market/detail.js';
export {
  applySkillInstall,
  downloadExtensionTar,
  installExtension,
  isTransientWriteError,
  planSkillInstall,
  resolveExtensionTarget,
} from './market/install.js';
export { applyPluginInstall, planPluginInstall } from './market/plugin-install.js';
export { formatPluginSubmitSuccess } from './market/format-plugin-submit-success.js';
export { submitLocalPlugin } from './market/submit-local-plugin.js';
export { marketEntryStatusText } from './market/status-text.js';
export { cmpSemver, comparePluginVersions, isComparableSemver } from './market/semver.js';
export { DEFAULT_ADD_TIMEOUT_MS, resolveDshCliPath, runDshPluginAdd } from './market/dsh-cli.js';
export { buildCliTarBuffer } from './market/cli-tar.js';
export { parseTarEntries } from './market/tar-extract.js';
export {
  DEFAULT_MARKET_PROFILE,
  coerceInstallProfile,
  isMarketProfile,
  pluginNodeModulesRoot,
  profilePluginsPathLabel,
  resolveArgvMarketProfile,
  resolveMarketProfileParam,
  resolveToolMarketProfile,
} from './market/profile.js';
