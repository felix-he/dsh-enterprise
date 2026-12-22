/**
 * @file 企业插件市场安装工具 · plugin_install
 * @desc 消费端统一安装入口：按条目类型分发——技能走安装事务（下载校验 → 清空重建落位 →
 *   写安装标记，热生效）；插件走官方 CLI 通道安装（下载源码包 → CLI 形态转换暂存 →
 *   dsh plugin --profile desktop add <tar>，依赖按范围从 registry 解析、继承桌面安装源
 *   配置，多包家族整体落位；装载发生在启动期，新会话才生效）。
 *   薄壳分层：本模块只承担参数 schema、输出 schema 与 render、execute 编排；安装事务域
 *   逻辑由 lib/market/install.js（入口分发 + 技能事务）与 lib/market/plugin-install.js
 *   （插件事务）封装——execute 内不直接接触 fs/child_process/fetch，安装零凭据（匿名
 *   下载）。工具面与消费引导技能 plugin-market-guide 固化的 UX 契约一致（技能热生效 /
 *   同层覆盖确认 / 插件新会话生效 / 升级自选 / 幂等收敛），偏差同增量修订引导。
 * @author felix-he
 */
import { installExtension } from './market/install.js';
import {
  pluginLoadEffectNote,
  pluginReinstalledTail,
  pluginRestartCallout,
} from './market/plugin-load-effect.js';
import { resolveToolMarketProfile } from './market/profile.js';

// ── 错误返回形态（plugin_submit / plugin_market 同款：不抛出，agent 可读中文引导）──
const ERROR_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    error: { type: 'string', required: true, description: '错误码，固定 install_error' },
    message: { type: 'string', required: true, description: '中文错误说明与引导' },
  },
};

function errorOut(message) {
  return { error: 'install_error', message };
}

// render（模型可见文本）：错误/用法/确认请求透出 message；安装结果转紧凑中文文案
function textBlock(text) {
  return [{ type: 'text', text }];
}

// 技能安装三态文案（热生效是 DSH 运行时 watcher 事实，如实报告）
function renderSkillResult(v) {
  const hot = '（热生效——/ 列表立即可用，无需重启）';
  let head;
  if (v.result === 'upgraded') {
    head = `已升级：${v.name}@v${v.previousVersion} → v${v.version}${hot}`;
  } else if (v.result === 'reinstalled') {
    head = `已重新落位：${v.name}@v${v.version}（内容已恢复为市场版本，同版本重复安装幂等）${hot}`;
  } else {
    head = `已安装：${v.name}@v${v.version}${v.overwrittenLocal ? '（已覆盖本机自建内容）' : ''}${hot}`;
  }
  return textBlock(`${head}\n指纹：${v.sha256}`);
}

// 插件安装三态文案（装载说明来自安装结果或按 profile 缺省补齐）
function renderPluginResult(v) {
  const profile = v.profile === 'web' ? 'web' : 'desktop';
  const loadNote = v.loadEffectNote ?? pluginLoadEffectNote(profile);
  const reinstalledTail = v.reinstalledTail ?? pluginReinstalledTail(profile);
  let head;
  if (v.result === 'upgraded') {
    head = `已升级：${v.name}@v${v.previousVersion} → v${v.version}${loadNote}`;
  } else if (v.result === 'reinstalled') {
    head = `已重新安装：${v.name}@v${v.version}${reinstalledTail}`;
  } else {
    head = `已安装：${v.name}@v${v.version}${loadNote}`;
  }
  const lines = [head];
  if (Array.isArray(v.siblingPackages) && v.siblingPackages.length > 0) {
    lines.push(`家族关联包：${v.siblingPackages.join('、')}（随主包整体落位）`);
  }
  lines.push(`指纹：${v.sha256}`);
  return textBlock(lines.join('\n'));
}

// ── plugin_install 工具 ───────────────────────────────────────────────────
function pluginInstallTool() {
  return {
    name: 'plugin_install',
    description:
      '从企业插件市场安装或升级条目到本机，按条目类型分发。技能：下载校验后落位 $DSH_HOME/skills/<名称>，' +
      '落位即热生效（/ 列表立即可用、无需重启）。插件：下载源码包后经当前进程官方 CLI（dsh plugin --profile ' +
      '<desktop|web> add <tar>）安装，多包家族整体落位；desktop profile 装载在桌面进程启动期——须完全退出并重启 ' +
      'DeepSeek Harness；web profile（云 home）装载在该云 home 进程重启后——须重启云 home 并重新打开会话；' +
      '须按安装结果中的装载说明向用户提示。安装耗时取决于依赖解析与下载，请耐心等待并如实转述进度。安装与升级恒取目录最新已发布' +
      '版本（同版本重复安装幂等收敛）。若目标位置已存在本机自建的同名技能，会先返回覆盖警示（本机内容将丢失），' +
      '经用户同意（confirm=true）后才清空重建；插件安装无确认闸门（包管理状态而非用户内容）。本机插件版本比市场' +
      '已发布版本新时，下载前拒绝安装、不提供回退；若要让市场收录该版本请使用 plugin_submit。名称在技能与插件两类' +
      '条目同名时以 type 参数指明。安装与浏览均为匿名零凭据。不带参数调用返回用法说明。',
    parameters: {
      target: {
        type: 'string',
        description:
          '要安装的技能名或插件包名（与 plugin_market 目录条目名一致）；缺省返回用法说明',
      },
      type: {
        type: 'string',
        enum: ['skill', 'plugin'],
        description: '条目类型（技能与插件同名时消歧）；缺省按名称唯一命中',
      },
      confirm: {
        type: 'boolean',
        description: '覆盖本机自建同名技能的确认标记：覆盖警示经用户同意后传 true 才执行',
      },
    },
    output: {
      schema: {
        oneOf: [
          {
            type: 'object',
            additionalProperties: false,
            description: '技能安装结果（安装 / 升级 / 重装三态）',
            properties: {
              type: {
                type: 'string',
                required: true,
                enum: ['skill'],
                description: '条目类型',
              },
              name: { type: 'string', required: true, description: '技能名' },
              version: {
                type: 'string',
                required: true,
                description: '安装的目录最新已发布版本',
              },
              result: {
                type: 'string',
                required: true,
                enum: ['installed', 'upgraded', 'reinstalled'],
                description:
                  'installed=全新安装或覆盖本机自建；upgraded=升级；reinstalled=同版本重装（幂等）',
              },
              previousVersion: {
                type: 'string',
                description: '升级/重装前的本机标记版本（upgraded / reinstalled 时存在）',
              },
              idempotent: {
                type: 'boolean',
                description: 'true=同版本重复安装（完整重装收敛，标记版本与最新一致）',
              },
              overwrittenLocal: {
                type: 'boolean',
                description: 'true=覆盖了本机自建同名内容（经用户确认）',
              },
              sha256: { type: 'string', required: true, description: '安装包指纹（溯源用）' },
              sizeBytes: { type: 'integer', required: true, description: '安装包字节数' },
            },
          },
          {
            type: 'object',
            additionalProperties: false,
            description:
              '插件安装结果（官方 CLI 通道安装 / 升级 / 重装三态；装载时机见 loadEffectNote）',
            properties: {
              type: {
                type: 'string',
                required: true,
                enum: ['plugin'],
                description: '条目类型',
              },
              name: { type: 'string', required: true, description: '插件包名' },
              version: {
                type: 'string',
                required: true,
                description: '安装的目录最新已发布版本',
              },
              result: {
                type: 'string',
                required: true,
                enum: ['installed', 'upgraded', 'reinstalled'],
                description:
                  'installed=全新安装；upgraded=升级；reinstalled=同版本重装（官方通道重跑、本机终态与市场版一致）',
              },
              previousVersion: {
                type: 'string',
                description: '升级/重装前的本机包版本（upgraded / reinstalled 时存在）',
              },
              idempotent: {
                type: 'boolean',
                description: 'true=同版本重复安装（通道重跑后本机版本与目录一致）',
              },
              siblingPackages: {
                type: 'array',
                items: { type: 'string' },
                description: '家族关联包名（随主包整体落位；主包独有时省略）',
              },
              profile: {
                type: 'string',
                enum: ['desktop', 'web'],
                description: '官方插件 profile（安装所用，与当前进程 profile 一致）',
              },
              loadEffectNote: {
                type: 'string',
                description: '装载时机说明（向用户呈现；按 profile 书写）',
              },
              restartCallout: {
                type: 'string',
                description: '重启指引短句（面板 callout 同源；按 profile 书写）',
              },
              reinstalledTail: {
                type: 'string',
                description: 'reinstalled 结果头句后缀（按 profile 书写；其它 result 可省略）',
              },
              sha256: { type: 'string', required: true, description: '安装包指纹（溯源用）' },
              sizeBytes: { type: 'integer', required: true, description: '安装包字节数' },
            },
          },
          {
            type: 'object',
            additionalProperties: false,
            description: '覆盖确认请求：目标为本机自建同名技能，未确认即中止（本机内容保持原样）',
            properties: {
              confirmRequired: {
                type: 'boolean',
                required: true,
                const: true,
                description: '固定 true',
              },
              type: { type: 'string', required: true, enum: ['skill'], description: '条目类型' },
              name: { type: 'string', required: true, description: '技能名' },
              version: { type: 'string', required: true, description: '待安装版本' },
              message: {
                type: 'string',
                required: true,
                description: '覆盖后果警示与确认指引（向用户呈现并确认）',
              },
            },
          },
          {
            type: 'object',
            additionalProperties: false,
            description: '用法说明（target 缺省时返回）',
            properties: {
              usage: { type: 'string', required: true, description: '用法与引导说明' },
            },
          },
          ERROR_SCHEMA,
        ],
      },
      render(_args, value) {
        if (value.error) return textBlock(value.message);
        if (value.usage) return textBlock(value.usage);
        if (value.confirmRequired) return textBlock(value.message);
        return value.type === 'plugin' ? renderPluginResult(value) : renderSkillResult(value);
      },
    },
    async execute(args) {
      try {
        const target = typeof args?.target === 'string' ? args.target.trim() : '';
        if (target === '') {
          return {
            usage:
              '用法：plugin_install target=<技能名或插件包名>（可选 type=skill/plugin 消歧同名条目；覆盖本机自建技能内容经用户确认后传 confirm=true）。' +
              '可先调用 plugin_market 浏览目录获取条目名；安装与升级均取目录最新已发布版本。技能热生效（/ 立即可用）；' +
              `插件经官方 CLI 安装（profile 取自当前进程，缺省 desktop）：desktop 须完全退出并重启 DeepSeek Harness；` +
              `web（云 home）须重启该云 home 后重新打开会话。装载说明见安装结果 loadEffectNote（${pluginRestartCallout('desktop')} / ${pluginRestartCallout('web')}）。`,
          };
        }
        const result = await installExtension({
          name: target,
          type: args?.type,
          confirm: args?.confirm === true,
          profile: resolveToolMarketProfile(),
        });
        if (!result.ok) return errorOut(result.message);
        return result.value;
      } catch {
        return errorOut('安装工具内部错误，请重试');
      }
    },
  };
}

export { pluginInstallTool };
