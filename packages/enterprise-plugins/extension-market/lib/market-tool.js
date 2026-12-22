/**
 * @file 企业插件市场浏览工具 · plugin_market
 * @desc 消费端目录浏览工具：匿名拉取已发布目录 + 本机安装状态标记 + 关键词检索 + 下架
 *   孤儿警示。薄壳分层：本模块只承担参数 schema、输出 schema 与 render、execute 编排；
 *   目录事务域逻辑（状态判据、装饰、过滤、note 装配）由 lib/market/catalog.js 封装——
 *   execute 内不直接接触 fs/fetch，浏览零凭据（与提交链凭据面无关）。工具面与消费引导
 *   技能 plugin-market-guide 固化的 UX 契约一致（无参列目录 / 关键词检索 / 状态标记 /
 *   匿名零凭据），偏差同增量修订引导。
 * @author felix-he
 */
import { browseMarket } from './market/catalog.js';
import { resolveToolMarketProfile } from './market/profile.js';
import { marketEntryStatusText } from './market/status-text.js';

// ── 错误返回形态（plugin_submit 同款：不抛出，agent 可读中文引导）────────────
const ERROR_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    error: { type: 'string', required: true, description: '错误码，固定 market_error' },
    message: { type: 'string', required: true, description: '中文错误说明与引导' },
  },
};

function errorOut(message) {
  return { error: 'market_error', message };
}

// render（模型可见文本）：错误透出 message；目录转分组清单 + 三态状态行 + 孤儿警示行
function textBlock(text) {
  return [{ type: 'text', text }];
}

// 条目行：状态句与市场面板 status-text.js 逐字一致
function entryStatusLine(entry) {
  const status = marketEntryStatusText(entry);
  return `- ${entry.name}@v${entry.latestVersion}（${status}）${entry.description ? `：${entry.description}` : ''}`;
}

// ── plugin_market 工具 ───────────────────────────────────────────────────
function pluginMarketTool() {
  return {
    name: 'plugin_market',
    description:
      '浏览企业插件市场已发布目录：不带参数列出全部条目（技能与插件分组、名称升序），或以 keyword 关键词检索' +
      '（名称/展示名/描述子串匹配，大小写不敏感）。各条目标注本机安装状态：未安装 / 已安装 vX / 已安装 vX、' +
      '最新 vY 可升级（技能为安装标记版本与目录最新不同；插件为本机版本 semver 落后于目录最新已发布版）/ ' +
      '已安装 vX、收录 vY，本机更新（仅插件：本机版本新于目录已发布最新，收录更新经 plugin_submit，市场不回退）。' +
      '浏览与下载无需任何凭据。本机经市场安装但目录已无该条目的技能，会在结果尾部呈现下架' +
      '警示行（已装内容不会被远程卸载）。安装与升级经 plugin_install 工具执行；插件本机更新经 plugin_submit。' +
      '若会话内不存在对应工具，说明企业壳发行物版本早于市场消费端交付。',
    parameters: {
      keyword: {
        type: 'string',
        description: '检索关键词（名称/展示名/描述子串，大小写不敏感）；缺省列出全部已发布条目',
      },
    },
    output: {
      schema: {
        oneOf: [
          {
            type: 'object',
            additionalProperties: false,
            description: '市场目录（已发布条目 + 本机安装状态 + 下架孤儿警示）',
            properties: {
              entries: {
                type: 'array',
                required: true,
                description: '已发布条目（技能组在前、组内名称升序；keyword 命中集）',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    id: {
                      type: 'string',
                      required: true,
                      description: '条目唯一 id（服务端 UUID；详情与安装的定位键）',
                    },
                    type: {
                      type: 'string',
                      required: true,
                      enum: ['skill', 'plugin'],
                      description: '条目类型',
                    },
                    name: { type: 'string', required: true, description: '技能名或插件包名' },
                    displayName: { type: 'string', description: '展示名（未提供即省略）' },
                    description: { type: 'string', description: '描述（未提供即省略）' },
                    latestVersion: {
                      type: 'string',
                      required: true,
                      description: '目录最新已发布版本',
                    },
                    sizeBytes: { type: 'integer', required: true, description: '条目包字节数' },
                    installed: { type: 'boolean', required: true, description: '本机是否已安装' },
                    installedVersion: {
                      type: 'string',
                      description: '本机已装版本（installed 时存在）',
                    },
                    upgradable: {
                      type: 'boolean',
                      description:
                        '可升级：技能为本机安装标记版本与目录最新已发布版不同；插件为本机版本 semver 落后于目录最新已发布版（installed 且可比较时存在）',
                    },
                    localAhead: {
                      type: 'boolean',
                      description:
                        '本机插件版本新于目录已发布最新（installed 且 semver 可比较时存在）',
                    },
                  },
                },
              },
              orphaned: {
                type: 'array',
                required: true,
                description:
                  '本机市场安装但目录已无该条目的技能（可能已下架；不受 keyword 过滤影响）',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    name: { type: 'string', required: true, description: '技能名' },
                    installedVersion: {
                      type: 'string',
                      required: true,
                      description: '本机安装标记版本',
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
        const lines = [];
        const skills = value.entries.filter((e) => e.type === 'skill');
        const plugins = value.entries.filter((e) => e.type === 'plugin');
        if (skills.length > 0) {
          lines.push('技能：');
          lines.push(...skills.map(entryStatusLine));
        }
        if (plugins.length > 0) {
          lines.push('插件：');
          lines.push(...plugins.map(entryStatusLine));
        }
        if (value.orphaned.length > 0) {
          lines.push('下架警示：');
          lines.push(
            ...value.orphaned.map(
              (o) =>
                `- ${o.name}（本机市场安装 v${o.installedVersion}，目录已无该条目——可能已被管理员下架；已装内容不会被远程卸载）`,
            ),
          );
        }
        return textBlock(lines.length > 0 ? [...lines, '', value.note].join('\n') : value.note);
      },
    },
    async execute(args) {
      try {
        const result = await browseMarket({
          keyword: args?.keyword,
          profile: resolveToolMarketProfile(),
        });
        if (!result.ok) return errorOut(result.message);
        return result.value;
      } catch {
        return errorOut('浏览工具内部错误，请重试');
      }
    },
  };
}

export { pluginMarketTool };
