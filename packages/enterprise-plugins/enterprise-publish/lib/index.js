/**
 * @file 发布专家插件 · node 半
 * @desc DSH 会话内 preset_submit 工具：本机专家 → draft 提交控制面。注册契约（官方 dsh-tool-fs /
 *   kb-tools 先例）：ctx.tools.register(defineTool(...))；本插件行声明于发布专家 preset 的 plugins
 *   内（cordis.patch.yml），只在发布会话装载——非发布会话零入口（工具不注册、persona 不加载）。
 *   服务端契约（packages/server/src/presets/routes.ts，以代码为准）：
 *   POST /api/presets/:presetId/versions（multipart：version/patchYaml/parentVersionId?/bundle tar；
 *   Authorization: Bearer <ENTERPRISE_SUBMIT>）→ { presetId, version, sha256, size, status:'draft',
 *   idempotent? }。
 *   凭据纪律：ENTERPRISE_SUBMIT 仅存本模块内存变量，不进 stdout/日志/错误消息/返回值；唯一磁盘
 *   落点 = $DSH_HOME/.credentials.yaml 顶层 refs.ENTERPRISE_SUBMIT（壳 start 时注入）。
 * @author felix-he
 */
/* global process, fetch, Buffer */
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { defineTool } from './define-tool.js';
import { MAX_BUNDLE_BYTES, packBundle } from './pack.js';

// ── ENTERPRISE_SUBMIT 读取（行级解析，不引 yaml 库；kb-tools KCT 同款纪律）──
const TOKEN_LINE_RE = /^ {2}ENTERPRISE_SUBMIT:[ \t]*(\S+)[ \t]*$/;
// 模块级缓存：401 后置回未读态，用户重跑 dsh-ent start 刷新后无需重启桌面即自愈
let tokenCache;

function readSubmitToken() {
  if (tokenCache !== undefined) return tokenCache;
  const home = process.env.DSH_HOME;
  if (!home) return null; // 无 DSH_HOME（非企业壳拉起）→ 视同未配置
  try {
    const path = join(home, '.credentials.yaml');
    if (existsSync(path)) {
      for (const line of readFileSync(path, 'utf8').split('\n')) {
        const m = TOKEN_LINE_RE.exec(line);
        if (m) {
          tokenCache = m[1];
          return tokenCache;
        }
      }
    }
  } catch {
    // 读取失败视同未配置（不缓存，下次调用重试）
  }
  return null;
}

// ── serverUrl 解析（对齐 client-shell/src/config.ts 的 SHELL_DIR 语义；kb-tools 同款）──
let serverUrlCache;

function readServerUrl() {
  if (serverUrlCache !== undefined) return serverUrlCache;
  const shellDir =
    process.env.DSH_ENT_DIR ??
    (process.env.DSH_HOME ? dirname(process.env.DSH_HOME) : undefined) ??
    join(homedir(), '.dsh-enterprise');
  try {
    const cfg = JSON.parse(readFileSync(join(shellDir, 'config.json'), 'utf8'));
    if (typeof cfg.serverUrl === 'string' && cfg.serverUrl) {
      serverUrlCache = cfg.serverUrl.replace(/\/+$/, '');
      return serverUrlCache;
    }
  } catch {
    // 配置缺失/损坏 → 未配置（不缓存）
  }
  return null;
}

// ── multipart 拼装（零依赖 Buffer 形态；verify:artifact-sync 实证：二进制必须 Buffer 拼装）──
function buildMultipart(fields, fileName, file) {
  const boundary = `----dsh-publish-${Math.random().toString(36).slice(2)}`;
  const parts = [];
  for (const [name, value] of Object.entries(fields)) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
        'utf8',
      ),
    );
  }
  parts.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="bundle"; filename="${fileName}"\r\n` +
        'Content-Type: application/octet-stream\r\n\r\n',
      'utf8',
    ),
    file,
    Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'),
  );
  return { body: Buffer.concat(parts), contentType: `multipart/form-data; boundary=${boundary}` };
}

// ── 状态码/错误码 → 中文说明（不含任何凭据信息）─────────────────────────
function httpMessage(status, body) {
  const code = body?.error;
  if (status === 401)
    return '发包凭据已过期或未换发，请重跑 dsh-ent start 刷新；仍无效则联系管理员';
  if (status === 403) return '无发包权限（ENTERPRISE_SUBMIT 未开通），请联系管理员开通提交权限';
  if (status === 409) return '版本冲突：该版本号已存在且内容不同，请递增版本号后重新提交';
  if (status === 413)
    return `bundle 超过 ${Math.floor(MAX_BUNDLE_BYTES / 1048576)} MiB 上限，请精简内容后重试`;
  if (status === 422) {
    const violations = Array.isArray(body?.violations) ? body.violations : [];
    const list = violations.map((v) => `${v.path}（${v.rule}）`).join('、');
    return `红线扫描未通过：${list || 'bundle 内含凭据/运行时状态类文件'}——请从专家目录中移除后重试`;
  }
  if (status === 400) {
    if (code === 'parent_version_required')
      return '非 admin 提交必须携带 parentVersionId（指向同一专家已发布版本的副本源谱系）';
    if (code === 'parent_version_invalid')
      return `谱系校验失败：${body?.message ?? 'parentVersionId 必须指向同一专家的已发布版本'}`;
    return `请求参数非法：${body?.message ?? code ?? 'bundle/version/patchYaml'}`;
  }
  if (status === 404) return '服务端路由不存在（版本不匹配），请联系管理员核对服务端版本';
  return `提交失败（HTTP ${status}${code ? `：${code}` : ''}）`;
}

// ── 错误返回形态（kb-tools 同款：不抛出，agent 可读中文引导）─────────────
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

function textBlock(text) {
  return [{ type: 'text', text }];
}

const VERSION_RE = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

// ── preset_submit 工具 ───────────────────────────────────────────────────
function presetSubmitTool() {
  return {
    name: 'preset_submit',
    description:
      '把本机开发完成的专家（preset）提交到企业控制面，登记为待审核的 draft 版本（发布由管理员在治理端操作）。' +
      '读取路径固定为 $DSH_HOME/preset-bundles/<presetId>/（官方开发面产出目录）。' +
      '提交事务在工具内原子完成：契约校验 → 打包（排除 .tmp/、__pycache__/、*.pyc；技能目录路径改写为物化形态）' +
      '→ 上传（凭据 ENTERPRISE_SUBMIT 由壳注入，无需用户提供）。' +
      '非管理员提交须携带 parentVersionId（个人副本改进的源版本谱系，可从治理端或管理员获取）。',
    parameters: {
      presetId: {
        type: 'string',
        required: true,
        description: '专家业务标识（preset-bundles/ 下的目录名）',
      },
      version: {
        type: 'string',
        required: true,
        description: '本次提交的版本号（语义化版本，如 1.1.0；同版本号内容不同会被 409 拒绝）',
      },
      parentVersionId: {
        type: 'string',
        description:
          '谱系（非管理员必填）：同一专家已发布版本的 uuid，声明本次提交源自哪个版本的副本',
      },
    },
    output: {
      schema: {
        oneOf: [
          {
            type: 'object',
            additionalProperties: false,
            description: '提交登记结果（恒 draft，待管理员审核发布）',
            properties: {
              presetId: { type: 'string', required: true, description: '专家业务标识' },
              version: { type: 'string', required: true, description: '版本号' },
              status: { type: 'string', required: true, description: '恒 draft（待审核）' },
              sha256: { type: 'string', required: true, description: 'bundle 指纹（溯源用）' },
              size: { type: 'integer', required: true, description: 'bundle 字节数' },
              idempotent: { type: 'boolean', description: 'true = 同版本同内容重复提交，幂等放行' },
            },
          },
          ERROR_SCHEMA,
        ],
      },
      render(_args, value) {
        if (value.error) return textBlock(value.message);
        const head = `已提交：${value.presetId}@${value.version}（状态 draft，待管理员审核发布）`;
        const extra = value.idempotent ? '\n（同版本同内容，幂等放行——此前已登记）' : '';
        return textBlock(`${head}${extra}\n指纹：${value.sha256}`);
      },
    },
    async execute(args) {
      try {
        const presetId = typeof args.presetId === 'string' ? args.presetId.trim() : '';
        const version = typeof args.version === 'string' ? args.version.trim() : '';
        if (!presetId || !/^[0-9A-Za-z][0-9A-Za-z._/-]{0,63}$/.test(presetId)) {
          return errorOut('presetId 非法（须为 preset-bundles/ 下的目录名，1-64 字符）');
        }
        if (!VERSION_RE.test(version)) {
          return errorOut('version 须为语义化版本（如 1.1.0）');
        }
        const parentVersionId =
          typeof args.parentVersionId === 'string' && args.parentVersionId.trim() !== ''
            ? args.parentVersionId.trim()
            : undefined;

        const home = process.env.DSH_HOME;
        if (!home) return errorOut('未运行于企业壳环境（缺少 DSH_HOME），无法定位专家目录');
        const srcDir = join(home, 'preset-bundles', presetId);
        if (!existsSync(srcDir)) {
          return errorOut(
            `未找到专家目录：${srcDir}\n请先在官方开发面（会话创造模式）产出该专家，或确认目录名（preset-bundles/ 下的目录名即 presetId）`,
          );
        }

        // 打包事务：契约校验 + 排除清单 + customSkillDirs 路径改写 + 确定性 tar（源目录零改动）
        let packed;
        try {
          packed = packBundle(srcDir, presetId);
        } catch (err) {
          return errorOut(`打包失败：${err instanceof Error ? err.message : String(err)}`);
        }

        const token = readSubmitToken();
        if (!token) {
          return errorOut(
            '未配置发包凭据（ENTERPRISE_SUBMIT）：请重跑 dsh-ent start 刷新凭据；若仍无凭据，' +
              '说明当前账号未开通提交权限，请联系管理员（或用管理员账号）开通',
          );
        }
        const serverUrl = readServerUrl();
        if (!serverUrl) {
          return errorOut(
            '企业服务地址未配置（~/.dsh-enterprise/config.json 缺 serverUrl），请检查企业壳安装',
          );
        }

        const { body, contentType } = buildMultipart(
          {
            version,
            patchYaml: packed.patchYaml,
            ...(parentVersionId ? { parentVersionId } : {}),
          },
          `${presetId}-${version}.tar`,
          packed.tarBuffer,
        );

        let res;
        try {
          res = await fetch(`${serverUrl}/api/presets/${encodeURIComponent(presetId)}/versions`, {
            method: 'POST',
            headers: { authorization: `Bearer ${token}`, 'content-type': contentType },
            body,
          });
        } catch {
          return errorOut('企业服务不可达，请稍后重试或联系管理员');
        }
        if (res.status === 401) tokenCache = undefined; // 凭据失效：置回未读态，重跑 start 后下次调用自愈
        let parsed = null;
        try {
          parsed = await res.json();
        } catch {
          // 非 JSON 错误体（如网关裸 502 页）保持 null，按状态码映射
        }
        if (res.status !== 200) return errorOut(httpMessage(res.status, parsed));
        return {
          presetId: parsed?.presetId ?? presetId,
          version: parsed?.version ?? version,
          status: 'draft',
          sha256: parsed?.sha256 ?? packed.sha256,
          size: parsed?.size ?? packed.tarBuffer.length,
          ...(parsed?.idempotent ? { idempotent: true } : {}),
        };
      } catch {
        return errorOut('提交工具内部错误，请重试');
      }
    },
  };
}

// ── 插件入口（cordis 装载：apply(ctx) 由宿主调用）─────────────────────────
// inject 'tools'：本行位于发布专家 preset 的 plugins 内，preset scope 创建 tools 服务后
// apply 才执行——工具仅在发布会话注册（非发布会话零入口的结构保证）
const inject = ['tools'];
const name = 'enterprise-publish';

async function apply(ctx) {
  ctx.tools.register(defineTool(presetSubmitTool()));
}

export { apply, inject, name };
