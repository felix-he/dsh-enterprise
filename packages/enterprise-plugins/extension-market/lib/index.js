/**
 * @file 企业插件市场常驻插件 · node 半
 * @desc DSH 会话内工具面：plugin_submit（本机技能与本机已安装的第三方插件 → 企业插件
 *   市场）、plugin_market（已发布目录浏览：匿名拉取 + 本机安装状态 + 关键词检索 + 下架
 *   孤儿警示）与 plugin_install（统一安装入口：技能下载校验 → 清空重建落位 → 热生效；
 *   插件下载源码包 → CLI 形态转换暂存 → 官方 CLI 通道安装，新会话生效）。
 *   薄壳分层：本模块只承担插件装载接线；提交事务的域逻辑由 lib/market.js 封装、浏览事务
 *   的域逻辑由 lib/market/catalog.js 封装、安装事务的域逻辑由 lib/market/install.js
 *   （入口分发 + 技能事务）与 lib/market/plugin-install.js（插件事务）封装——execute
 *   内不直接接触 fetch/Buffer/child_process，提交凭据不经过本层（浏览与安装零凭据）。
 *   装载语义（kb-tools 同族常驻件）：本包声明于发行物 root 的 plugins insert 行，inject ['tools']
 *   使 apply 等到会话创建 tools 服务才执行——每个 agent 会话都会注册 plugin_submit、
 *   plugin_market 与 plugin_install（常驻可用），区别于声明在发布专家 preset plugins 内、
 *   仅发布会话装载的 enterprise-publish。
 *   同时注册消费引导技能 plugin-market-guide（市场用法 + 同名遮蔽排查，定义见
 *   lib/market-guide.js）——与工具同会话面常驻。
 *   提交对象判型（按对象所在位置自动判型，两类来源不相交）：
 *   技能名探测 $DSH_HOME/skills/<名称>/SKILL.md（会话内以 /<名称> 调用的技能）——提交即发布；
 *   插件包名探测 $DSH_HOME/profiles/<profile>/node_modules/<包名>（profile 缺省 desktop，
 *   云 home 为 web；经官方插件管理器安装的第三方
 *   插件）——登记为 draft，管理员审核发布后目录全员可见。
 * @author felix-he
 */
/* global process */
import { defineTool } from './define-tool.js';
import { pluginInstallTool } from './install-tool.js';
import { marketGuideSkill } from './market-guide.js';
import { pluginMarketTool } from './market-tool.js';
import {
  listPluginCandidates,
  listSkillCandidates,
  readExtensionSubmitToken,
  readServerUrl,
  resolveSkillDir,
  submitLocalPlugin,
  submitSkill,
} from './market.js';
import { profilePluginsPathLabel, resolveToolMarketProfile } from './market/profile.js';

// ── 错误返回形态（kb-tools / enterprise-publish 同款：不抛出，agent 可读中文引导）─
const ERROR_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    error: { type: 'string', required: true, description: '错误码，固定 submit_error' },
    message: { type: 'string', required: true, description: '中文错误说明与引导' },
  },
};

function errorOut(message) {
  return { error: 'submit_error', message };
}

// render（模型可见文本）：错误透出 message；候选/提交结果转紧凑中文文案
function textBlock(text) {
  return [{ type: 'text', text }];
}

// ── 统一候选（技能 + 插件，条目 type 标注；note 缺省按有无候选给用法或空态引导）──
function unifiedCandidates(dshHome, note, profile) {
  const skills = listSkillCandidates(dshHome).map((c) => ({ ...c, type: 'skill' }));
  const plugins = listPluginCandidates(dshHome, profile).map((c) => ({ ...c, type: 'plugin' }));
  const candidates = [...skills, ...plugins];
  const resolvedNote =
    note !== undefined
      ? note
      : candidates.length > 0
        ? '调用 plugin_submit 并提供 target=<名称> 即可提交；技能提交即发布、插件登记为待审核 draft（管理员审核发布后目录全员可见），提交均实名归因。'
        : '本机尚无可提交对象：可在会话内创建技能（$DSH_HOME/skills/<名称>/SKILL.md），或经官方插件管理器安装第三方插件后再提交。';
  return { candidates, note: resolvedNote };
}

// ── plugin_submit 工具 ───────────────────────────────────────────────────
function pluginSubmitTool() {
  return {
    name: 'plugin_submit',
    description:
      '把本机扩展提交到企业插件市场，按名称自动判型：技能（$DSH_HOME/skills/ 下的目录，即会话内以 / 调用的技能）' +
      '与第三方插件（本机当前官方 profile 下的 profiles/desktop 或 profiles/web/node_modules/ 包，' +
      '如 dsh-cost-meter、@scope/pkg，经官方插件管理器安装）。' +
      '两类发布语义不同：技能提交即发布（无审核闸门，目录全员立即可见）；插件提交登记为待审核 draft，' +
      '管理员审核发布后目录全员可见。提交均实名归因，请确认内容适合企业共享。多包家族（多个包名共享同一前缀）' +
      '只需提交主包，关联包自动一并采集提交。若扩展来自外部仓库或第三方，应以 origin=upstream 提交并提供 ' +
      'upstreamRepo（来源追溯有真实处置价值）。不带参数调用可列出本机可提交的技能与插件。',
    parameters: {
      target: {
        type: 'string',
        description: '技能名或插件包名（如 dsh-cost-meter、@scope/pkg）；缺省列出本机可提交候选',
      },
      origin: {
        type: 'string',
        enum: ['original', 'upstream'],
        description: '来源声明：original=自建（缺省）；upstream=外部来源（须提供 upstreamRepo）',
      },
      upstreamRepo: {
        type: 'string',
        description: '外部仓库或 registry 地址（origin=upstream 时必填）',
      },
      upstreamVersion: { type: 'string', description: '上游版本（可选）' },
      license: { type: 'string', description: '许可证（建议填写）' },
      displayName: { type: 'string', description: '市场展示名；缺省不覆盖既有值' },
      description: {
        type: 'string',
        description: '市场描述；缺省取 SKILL.md 的 description 或包内声明',
      },
    },
    output: {
      schema: {
        oneOf: [
          {
            type: 'object',
            additionalProperties: false,
            description: '提交结果（技能提交即发布；插件登记为待审核 draft）',
            properties: {
              type: {
                type: 'string',
                required: true,
                description: '提交对象类型：skill 或 plugin',
              },
              name: { type: 'string', required: true, description: '技能名或插件包名' },
              version: {
                type: 'string',
                required: true,
                description: '版本号（技能为服务端自增；插件取 package.json）',
              },
              status: {
                type: 'string',
                required: true,
                description: '登记状态（published/draft/unpublished）',
              },
              sha256: { type: 'string', required: true, description: '扩展包指纹（溯源用）' },
              size: { type: 'integer', required: true, description: '扩展包字节数' },
              idempotent: {
                type: 'boolean',
                description: 'true=内容与该版本登记一致，幂等返回既有版本',
              },
            },
          },
          {
            type: 'object',
            additionalProperties: false,
            description: '本机可提交候选列表（target 缺省或未命中时返回，用于引导下一步）',
            properties: {
              candidates: {
                type: 'array',
                required: true,
                description: '本机可提交候选：技能与第三方插件（按名排序）',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    name: { type: 'string', required: true, description: '名称（target 取值）' },
                    type: {
                      type: 'string',
                      required: true,
                      description: '候选类型：skill 或 plugin',
                    },
                    version: { type: 'string', description: '已安装版本（插件候选携带）' },
                    description: {
                      type: 'string',
                      description: '描述（来自 SKILL.md frontmatter 或包内声明）',
                    },
                  },
                },
              },
              note: { type: 'string', required: true, description: '用法或引导说明' },
            },
          },
          ERROR_SCHEMA,
        ],
      },
      render(_args, value) {
        if (value.error) return textBlock(value.message);
        if (Array.isArray(value.candidates)) {
          const skills = value.candidates.filter((c) => c.type === 'skill');
          const plugins = value.candidates.filter((c) => c.type === 'plugin');
          const pluginPath =
            typeof value.pluginPathLabel === 'string'
              ? value.pluginPathLabel
              : 'profiles/desktop/node_modules';
          const lines = [];
          if (skills.length > 0) {
            lines.push('本机可提交的技能（$DSH_HOME/skills/）：');
            lines.push(
              ...skills.map((c) =>
                c.description ? `- ${c.name}：${c.description}` : `- ${c.name}`,
              ),
            );
          }
          if (plugins.length > 0) {
            lines.push(`本机已安装的第三方插件（${pluginPath}/）：`);
            lines.push(
              ...plugins.map((c) =>
                c.description
                  ? `- ${c.name}@${c.version}：${c.description}`
                  : `- ${c.name}@${c.version}`,
              ),
            );
          }
          if (lines.length === 0) lines.push('本机尚无可提交的技能或已安装的第三方插件。');
          return textBlock([...lines, '', value.note].join('\n'));
        }
        // 成功渲染按对象类型与登记状态分化：技能恒 published（提交即发布）；插件三态
        const head =
          value.type === 'plugin' && value.status === 'draft'
            ? `已登记待审核：${value.name}@v${value.version}（管理员审核发布后目录全员可见）`
            : value.type === 'plugin' && value.status === 'unpublished'
              ? `已下架：${value.name}@v${value.version}（该版本已下架，目录不再可见）`
              : value.type === 'plugin'
                ? `已发布：${value.name}@v${value.version}（该版本已发布，目录全员可见）`
                : `已发布：${value.name}@v${value.version}（技能提交即发布，目录全员立即可见）`;
        const extra = value.idempotent ? '\n（内容与最新版一致，幂等返回既有版本）' : '';
        return textBlock(`${head}${extra}\n指纹：${value.sha256}`);
      },
    },
    async execute(args) {
      try {
        const home = process.env.DSH_HOME;
        if (!home)
          return errorOut('未运行于企业壳环境（缺少 DSH_HOME），无法定位本机技能与插件目录');
        const marketProfile = resolveToolMarketProfile();
        const pluginPathLabel = profilePluginsPathLabel(marketProfile);

        // 无 target → 统一候选（合法件才入面，附用法引导）
        const target = typeof args.target === 'string' ? args.target.trim() : '';
        if (target === '') {
          const listed = unifiedCandidates(home, undefined, marketProfile);
          return { ...listed, pluginPathLabel };
        }

        // 判型合流：技能根命中 → 技能事务；未命中 → 插件包探测；均未命中 → 统一候选引导
        // （不报技术性错误——路径形态、大写名等非法形态同按未命中处理）
        const resolved = resolveSkillDir(home, target);
        if (resolved.ok) {
          const token = readExtensionSubmitToken();
          if (!token) {
            return errorOut(
              '未配置提交凭据（ENTERPRISE_EXTENSION_SUBMIT）：请重跑 dsh-ent start 刷新提交凭据；若仍无效请联系管理员',
            );
          }
          const serverUrl = readServerUrl();
          if (!serverUrl) {
            return errorOut(
              '企业服务地址未配置（~/.dsh-enterprise/config.json 缺 serverUrl），请检查企业壳安装',
            );
          }

          // 元数据原样透传给域层，长度/枚举等规整校验由其统一把关（违规转中文错误返回）
          const meta = {
            origin: args.origin,
            upstreamRepo: args.upstreamRepo,
            upstreamVersion: args.upstreamVersion,
            license: args.license,
            displayName: args.displayName,
            description: args.description,
          };
          const result = await submitSkill({
            serverUrl,
            token,
            skillDir: resolved.dir,
            frontmatter: resolved.frontmatter,
            meta,
          });
          if (!result.ok) return errorOut(result.message);
          return {
            type: 'skill',
            name: result.value.name,
            version: result.value.version,
            status: result.value.status,
            sha256: result.value.sha256,
            size: result.value.size,
            ...(result.value.idempotent ? { idempotent: true } : {}),
          };
        }
        if (!resolved.miss) return errorOut(resolved.reason); // 命中但不可提交（形态/frontmatter 问题）

        // 技能未命中 → 插件包判型（本机已安装的第三方插件）
        const meta = {
          origin: args.origin,
          upstreamRepo: args.upstreamRepo,
          upstreamVersion: args.upstreamVersion,
          license: args.license,
          displayName: args.displayName,
          description: args.description,
        };
        const pluginResult = await submitLocalPlugin(home, target, meta, marketProfile);
        if (pluginResult.ok) {
          return {
            type: 'plugin',
            name: pluginResult.value.name,
            version: pluginResult.value.version,
            status: pluginResult.value.status,
            sha256: pluginResult.value.sha256,
            size: pluginResult.value.size,
            ...(pluginResult.value.idempotent ? { idempotent: true } : {}),
          };
        }
        if (pluginResult.miss !== true) {
          return errorOut(pluginResult.message);
        }

        // 两类来源均未命中 → 统一候选 + 定位引导
        const missNote =
          `未找到「${target}」。以上为本机可提交的候选：技能位于 $DSH_HOME/skills/<名称>（目录形态，根直属 SKILL.md），` +
          `第三方插件位于 ${pluginPathLabel}/<包名>（经官方插件管理器安装）。`;
        const listed = unifiedCandidates(home, missNote, marketProfile);
        return { ...listed, pluginPathLabel };
      } catch {
        return errorOut('提交工具内部错误，请重试');
      }
    },
  };
}

// ── 插件入口（cordis 装载：apply(ctx) 由宿主调用）─────────────────────────
// root insert 行装配 + inject ['tools', 'skills']：任何创建 tools 服务的会话（即每个
// agent 会话）都执行 apply 注册工具与消费引导技能——常驻件（kb-tools 同族），与
// enterprise-publish 的发布会话限定装载相对。skills（SkillRegistry）root scope 即存在，
// apply 待全部 inject 满足才执行，与 tools 同落 preset scope（kb-tools 同形态）。
const inject = ['tools', 'skills'];
const name = 'extension-market';

async function apply(ctx) {
  ctx.tools.register(defineTool(pluginSubmitTool()));
  ctx.tools.register(defineTool(pluginMarketTool()));
  ctx.tools.register(defineTool(pluginInstallTool()));
  ctx.skills.register(marketGuideSkill);
}

export { apply, inject, name };
