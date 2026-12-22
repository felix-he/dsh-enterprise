/**
 * @file 企业 KB 工具插件 · node 半
 * @desc 会话内注册 kb_list_vaults / kb_search / kb_read / kb_submit 与 kb-retrieval 技能；
 *   Bearer KCT 直调企业 KB API（packages/server/src/kb）。凭据仅内存 + refs.ENTERPRISE_KB，不进日志与返回值。
 * @author felix-he
 */
/* global process, fetch, URLSearchParams */
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { defineTool } from './define-tool.js';

/** 与 packages/server/src/kb/store.ts VAULT_ID_RE 一致 */
const VAULT_ID_RE = /^[a-z0-9][a-z0-9-_]{0,63}$/;

/** refs 段两空格缩进的 ENTERPRISE_KB 行（对齐壳 injectKct） */
const KCT_LINE_RE = /^ {2}ENTERPRISE_KB:[ \t]*(\S+)[ \t]*$/;

/**
 * KCT 内存缓存：已读为 string；401 后 undefined 以便重读文件；未配置不缓存。
 */
let kctCache;

/**
 * 从 $DSH_HOME/.credentials.yaml 读取 ENTERPRISE_KB。
 * @returns {string|null} KCT 明文，未配置为 null
 */
function readKct() {
  if (kctCache !== undefined) return kctCache;
  const home = process.env.DSH_HOME;
  if (!home) return null; // 无 DSH_HOME（非企业壳拉起）→ 视同未配置
  try {
    const path = join(home, '.credentials.yaml');
    if (existsSync(path)) {
      for (const line of readFileSync(path, 'utf8').split('\n')) {
        const m = KCT_LINE_RE.exec(line);
        if (m) {
          kctCache = m[1];
          return kctCache;
        }
      }
    }
  } catch {
    // 读取失败视同未配置（不缓存，下次调用重试）
  }
  return null;
}

/** serverUrl 解析结果缓存 */
let serverUrlCache;

/**
 * 读取企业服务地址（DSH_ENT_DIR/config.json，回退 DSH_HOME 父级或 ~/.dsh-enterprise）。
 * @returns {string|null} 去尾斜杠的 serverUrl
 */
function readServerUrl() {
  if (serverUrlCache !== undefined) return serverUrlCache;
  const shellDir =
    process.env.DSH_ENT_DIR ??
    (process.env.DSH_HOME ? dirname(process.env.DSH_HOME) : undefined) ??
    join(homedir(), '.dsh-enterprise');
  try {
    const cfg = JSON.parse(readFileSync(join(shellDir, 'config.json'), 'utf8'));
    if (typeof cfg.serverUrl === 'string' && cfg.serverUrl) {
      serverUrlCache = cfg.serverUrl.replace(/\/+$/, ''); // 防御性去尾斜杠，拼路径统一
      return serverUrlCache;
    }
  } catch {
    // 配置缺失/损坏 → 未配置（不缓存）
  }
  return null;
}

/**
 * 从工具 execute 上下文取会话 id，供 x-dsh-session-id（最长 128）；缺失则返回 null。
 * @param {object|undefined} exec DSH 工具第二参
 * @returns {string|null} 截断至 128 的会话 id
 */
function sessionIdOf(exec) {
  const id = exec?.agent?.session?.id;
  return typeof id === 'string' && id ? id.slice(0, 128) : null;
}

/**
 * 发起 KB HTTP 请求；成功状态码由 successStatuses 指定（读链 200，投稿 201）。
 * @returns {Promise<{ok:true, body:object}|{ok:false, message:string}>} 解析后的 JSON 或中文错误
 */
async function kbRequest({
  serverUrl,
  path,
  kct,
  sessionId,
  signal,
  method = 'GET',
  body,
  successStatuses = [200],
  httpContext,
}) {
  let res;
  const headers = {
    authorization: `Bearer ${kct}`,
    ...(sessionId ? { 'x-dsh-session-id': sessionId } : {}),
  };
  const init = { method, headers, signal };
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  try {
    res = await fetch(`${serverUrl}${path}`, init);
  } catch (err) {
    if (err?.name === 'AbortError') return { ok: false, message: '请求已取消' };
    return { ok: false, message: '企业服务不可达' };
  }
  if (successStatuses.includes(res.status)) {
    try {
      return { ok: true, body: await res.json() };
    } catch {
      return { ok: false, message: 'KB 响应格式异常（非 JSON）' };
    }
  }
  if (res.status === 401) kctCache = undefined; // 凭据失效：置回未读态，重跑 start 后下次调用自愈
  let errBody = null;
  try {
    errBody = await res.json();
  } catch {
    // 非 JSON 错误体（如网关裸 502 页）保持 null，仅按状态码映射
  }
  return { ok: false, message: httpMessage(res.status, errBody?.error, httpContext) };
}

/**
 * HTTP 状态与业务 error 码 → agent 可见中文（不含凭据）。
 * @param {number} status HTTP 状态码
 * @param {string|undefined} code 响应体 error 字段
 * @param {string} [httpContext] 为 submit 时 403 文案区分投稿
 * @returns {string} 中文说明
 */
function httpMessage(status, code, httpContext) {
  if (status === 401) return 'KB 凭据已过期或未换发，请重跑 dsh-ent start 刷新';
  if (status === 403) {
    if (httpContext === 'submit') {
      return '该 vault 未授权或不可投稿，请用 kb_list_vaults 核对可投递库';
    }
    return '该 vault 未授权，请用 kb_list_vaults 核对可用清单';
  }
  if (status === 503) return '审计通道不可用，结果未下发';
  if (status === 400 && code === 'invalid_path') return '文档路径非法（不允许穿越或非法字符）';
  if (status === 400 && code === 'invalid_suggested_path')
    return '建议路径非法（不允许穿越、隐藏段或排除目录）';
  if (status === 400 && code === 'not_a_document') return '仅支持读取 .md 文档';
  if (status === 400 && code === 'invalid_vault_id') return 'vaultId 非法';
  if (status === 413 && code === 'submission_too_large') return '正文超过投稿大小上限';
  if (status === 404 && code === 'vault_not_registered') return '目标库未注册或索引未就绪';
  if (status === 404) return '文档不存在或 vault 索引未就绪';
  return `KB 请求失败（HTTP ${status}${code ? `：${code}` : ''}）`;
}

/**
 * 读凭据与服务地址后调用 kbRequest；各工具 execute 共用。
 * @param {object} exec 工具执行上下文（含 signal、agent.session）
 * @param {string} path 以 /api/kb 开头的路径
 * @param {object} [opts] 可选 method、body、successStatuses、httpContext
 * @returns {Promise<{ok:true, body:object}|{ok:false, message:string}>} 与 kbRequest 相同
 */
async function callKb(exec, path, opts = {}) {
  const kct = readKct();
  if (!kct)
    return {
      ok: false,
      message: 'KB 未配置凭据（未换发或无授权），请重跑 dsh-ent start 或联系管理员',
    };
  const serverUrl = readServerUrl();
  if (!serverUrl)
    return {
      ok: false,
      message: '企业服务地址未配置（~/.dsh-enterprise/config.json 缺 serverUrl），请检查企业壳安装',
    };
  return kbRequest({
    serverUrl,
    path,
    kct,
    sessionId: sessionIdOf(exec),
    signal: exec?.signal,
    method: opts.method,
    body: opts.body,
    successStatuses: opts.successStatuses,
    httpContext: opts.httpContext,
  });
}

/**
 * 投稿 suggestedPath 本地子集校验（完整纪律由服务端 assertSuggestedPath 把关）。
 * @param {string} rel vault 内相对路径
 * @returns {string|null} 错误中文，合法为 null
 */
function validateSuggestedPath(rel) {
  if (
    rel.length === 0 ||
    rel.length > 512 ||
    rel.includes('\0') ||
    rel.includes('\\') ||
    rel.startsWith('/')
  ) {
    return '建议路径非法（不允许穿越或非法字符）';
  }
  const segments = rel.split('/');
  for (const seg of segments) {
    if (seg === '' || seg === '.' || seg === '..') {
      return '建议路径非法（不允许穿越或非法字符）';
    }
  }
  return null;
}

/**
 * 校验 POST submissions 201 回执必填字段。
 * @param {unknown} body 服务端 JSON 体
 * @returns {{ok:true, value:object}|{ok:false, message:string}} 规范化回执或中文错误
 */
function parseSubmissionCreated(body) {
  if (!body || typeof body !== 'object') {
    return { ok: false, message: 'KB 响应格式异常（投稿回执缺失）' };
  }
  const b = /** @type {Record<string, unknown>} */ (body);
  const { id, vaultId, status, sha256, bytes, createdAt } = b;
  if (typeof id !== 'string' || id.length === 0) {
    return { ok: false, message: 'KB 响应格式异常（投稿 id 无效）' };
  }
  if (typeof vaultId !== 'string' || vaultId.length === 0) {
    return { ok: false, message: 'KB 响应格式异常（vaultId 无效）' };
  }
  if (typeof status !== 'string' || status.length === 0) {
    return { ok: false, message: 'KB 响应格式异常（status 无效）' };
  }
  if (typeof sha256 !== 'string' || sha256.length === 0) {
    return { ok: false, message: 'KB 响应格式异常（sha256 无效）' };
  }
  if (!Number.isInteger(bytes) || bytes < 0) {
    return { ok: false, message: 'KB 响应格式异常（bytes 无效）' };
  }
  if (typeof createdAt !== 'string' || createdAt.length === 0) {
    return { ok: false, message: 'KB 响应格式异常（createdAt 无效）' };
  }
  const st = b.suggestedTitle;
  const sp = b.suggestedPath;
  return {
    ok: true,
    value: {
      id,
      vaultId,
      status,
      suggestedTitle: typeof st === 'string' ? st : null,
      suggestedPath: typeof sp === 'string' ? sp : null,
      sha256,
      bytes,
      createdAt,
    },
  };
}

/** 工具失败态 output.schema 分支 */
const ERROR_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    error: { type: 'string', required: true, description: '错误码，固定 kb_error' },
    message: { type: 'string', required: true, description: '中文错误说明与引导' },
  },
};

/**
 * 构造工具失败返回值（不抛异常）。
 * @param {string} message 中文说明
 * @returns {{error:'kb_error', message:string}} agent 可读失败体
 */
function errorOut(message) {
  return { error: 'kb_error', message };
}

/**
 * DSH 工具 output.render 文本块。
 * @param {string} text 展示正文
 * @returns {Array<{type:'text', text:string}>} output.render 单段文本
 */
function textBlock(text) {
  return [{ type: 'text', text }];
}

function kbListVaultsTool() {
  return {
    name: 'kb_list_vaults',
    description:
      '列出当前凭据可用的企业知识库（KB）vault 清单（vaultId、displayName、canWrite）。' +
      '会话开始检索前应先调用本工具选定一个 vault，并在同一会话内沿用该 vaultId' +
      '（单会话单 vault）；需要切换 vault 时再重新调用核对。' +
      '用户要投稿但未点名目标库时：只把 canWrite 为 true 的库列给用户并等待其确认，' +
      '本轮不要调用 kb_submit；只有可投递库时也不要替用户自动选定。',
    parameters: {}, // 无参数
    output: {
      schema: {
        oneOf: [
          {
            type: 'array',
            description: '可用 vault 清单',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                vaultId: {
                  type: 'string',
                  required: true,
                  description: 'vault 标识，供 kb_search / kb_read 使用',
                },
                displayName: { type: 'string', required: true, description: 'vault 展示名' },
                canWrite: {
                  type: 'boolean',
                  required: true,
                  description: 'true 表示可向该库收件投稿（可写包含可读）',
                },
              },
            },
          },
          ERROR_SCHEMA,
        ],
      },
      render(_args, value) {
        if (value.error) return textBlock(value.message);
        const lines = value.map((v) => {
          const tag = v.canWrite ? '可投稿' : '只读';
          return `- ${v.vaultId}：${v.displayName}（${tag}）`;
        });
        return textBlock(lines.length > 0 ? lines.join('\n') : '（当前凭据无可用 vault）');
      },
    },
    async execute(_args, exec) {
      try {
        const r = await callKb(exec, '/api/kb/vaults');
        if (!r.ok) return errorOut(r.message);
        const vaults = Array.isArray(r.body?.vaults) ? r.body.vaults : [];
        return vaults.map((v) => ({
          vaultId: v.vaultId,
          displayName: v.displayName,
          canWrite: v.canWrite === true,
        }));
      } catch {
        return errorOut('KB 工具内部错误，请重试');
      }
    },
  };
}

function kbSearchTool() {
  return {
    name: 'kb_search',
    description:
      '在企业知识库（KB）指定 vault 内做关键词检索，返回命中列表' +
      '（path / title / snippet / score / sha256 / bytes，按 score 降序）。' +
      'vaultId 来自 kb_list_vaults；命中项的 path 可传给 kb_read 读取文档原文。' +
      '检索词支持中文（2-gram 分词，短语连续命中效果最好）。',
    parameters: {
      vaultId: { type: 'string', required: true, description: 'vault 标识（kb_list_vaults 获取）' },
      q: { type: 'string', required: true, description: '检索词，1-256 字符，建议给出具体关键词' },
      limit: { type: 'integer', default: 10, description: '返回条数上限，1-50，默认 10' },
    },
    output: {
      schema: {
        oneOf: [
          {
            type: 'array',
            description: '命中列表（score 降序）',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                path: {
                  type: 'string',
                  required: true,
                  description: 'vault 内相对路径，可传给 kb_read',
                },
                title: { type: 'string', required: true, description: '文档标题' },
                snippet: { type: 'string', required: true, description: '命中上下文摘录' },
                score: { type: 'number', required: true, description: '相关性得分' },
                sha256: { type: 'string', required: true, description: '文档整文件指纹（溯源用）' },
                bytes: { type: 'integer', required: true, description: '文档字节数' },
              },
            },
          },
          ERROR_SCHEMA,
        ],
      },
      render(_args, value) {
        if (value.error) return textBlock(value.message);
        const lines = value.map((h) => `- ${h.path}｜${h.title}｜${h.snippet}（score ${h.score}）`);
        return textBlock(lines.length > 0 ? lines.join('\n') : '（无命中，可调整检索词重试）');
      },
    },
    async execute(args, exec) {
      try {
        // schema DSL 不支持长度/数值范围约束（编译器仅接受 type/enum/const + 注解键），
        // 范围校验在此兜底；服务端 AJV 仍会最终把关
        const q = typeof args.q === 'string' ? args.q.trim() : '';
        if (q.length < 1) return errorOut('检索词不能为空（1-256 字符）');
        if (q.length > 256) return errorOut('检索词过长（上限 256 字符）');
        const limit = args.limit ?? 10; // schema 的 default 仅为注解，不注入实参，此处兜底
        if (!Number.isInteger(limit) || limit < 1 || limit > 50)
          return errorOut('limit 需为 1-50 的整数');
        const vaultId = encodeURIComponent(args.vaultId);
        const query = new URLSearchParams({ q, limit: String(limit) });
        const r = await callKb(exec, `/api/kb/vaults/${vaultId}/search?${query}`);
        if (!r.ok) return errorOut(r.message);
        const results = Array.isArray(r.body?.results) ? r.body.results : [];
        // 透传服务端命中结构（KbHit：path/title/snippet/score/sha256/bytes）
        return results.map((h) => ({
          path: h.path,
          title: h.title,
          snippet: h.snippet,
          score: h.score,
          sha256: h.sha256,
          bytes: h.bytes,
        }));
      } catch {
        return errorOut('KB 工具内部错误，请重试');
      }
    },
  };
}

function kbReadTool() {
  return {
    name: 'kb_read',
    description:
      '读取企业知识库（KB）指定 vault 内一篇 markdown 文档的原文' +
      '（path / title / frontmatter / content / sha256 / bytes）。' +
      'path 来自 kb_search 命中项（vault 内相对路径）；sha256 为整文件指纹，' +
      '引用文档内容时可据此溯源。仅支持 .md 文档。',
    parameters: {
      vaultId: { type: 'string', required: true, description: 'vault 标识（kb_list_vaults 获取）' },
      path: {
        type: 'string',
        required: true,
        description: '文档在 vault 内的相对路径（kb_search 命中项的 path）',
      },
    },
    output: {
      schema: {
        oneOf: [
          {
            type: 'object',
            additionalProperties: false,
            description: '文档原文',
            properties: {
              path: { type: 'string', required: true, description: 'vault 内相对路径' },
              title: { type: 'string', required: true, description: '文档标题' },
              frontmatter: {
                oneOf: [{ type: 'string' }, { type: 'null' }],
                description: 'YAML frontmatter 原文（分隔行之间的内容），无则为 null',
              },
              content: { type: 'string', required: true, description: 'markdown 正文' },
              sha256: {
                type: 'string',
                required: true,
                description: '整文件 sha256 指纹（溯源用）',
              },
              bytes: { type: 'integer', required: true, description: '整文件字节数' },
            },
          },
          ERROR_SCHEMA,
        ],
      },
      render(_args, value) {
        if (value.error) return textBlock(value.message);
        // frontmatter 还原分隔行包裹后与正文拼接，保持与磁盘原文一致的可读形态
        const fm = value.frontmatter ? `---\n${value.frontmatter}---\n` : '';
        return textBlock(`${fm}${value.content}`);
      },
    },
    async execute(args, exec) {
      try {
        const rel = typeof args.path === 'string' ? args.path.trim() : '';
        if (!rel) return errorOut('path 不能为空（传入 kb_search 命中项的 path）');
        // 提前拒绝空段 / "." / ".." 段：这类段不会被 encodeURIComponent 编码（"." 不属转义集），
        // fetch 端 WHATWG URL 规范化会把 ".." 折叠掉，行为退化为 404/403 而非确定性的路径非法；
        // 在此显式拒绝使行为确定。其余穿越/非法字符（含编码变体）由服务端 resolveVaultPath 统一判定
        const segments = rel.split('/');
        if (segments.some((s) => s === '' || s === '.' || s === '..')) {
          return errorOut('文档路径非法（不允许穿越或非法字符）');
        }
        // 逐段编码、保留分隔符
        const encoded = segments.map(encodeURIComponent).join('/');
        const vaultId = encodeURIComponent(args.vaultId);
        const r = await callKb(exec, `/api/kb/vaults/${vaultId}/docs/${encoded}`);
        if (!r.ok) return errorOut(r.message);
        // 透传服务端响应核心字段（vaultId 已知故略去）
        return {
          path: r.body?.path,
          title: r.body?.title,
          frontmatter: r.body?.frontmatter ?? null,
          content: r.body?.content,
          sha256: r.body?.sha256,
          bytes: r.body?.bytes,
        };
      } catch {
        return errorOut('KB 工具内部错误，请重试');
      }
    },
  };
}

function kbSubmitTool() {
  return {
    name: 'kb_submit',
    description:
      '将一整篇 markdown 投稿到指定 vault 的收件（待审，不进正式库）。' +
      '仅当用户已明确要求投稿，且本轮对话中已点名目标 vaultId（或展示名并已对应到 vaultId）时调用。' +
      '用户要投稿但未点名库时：先调用 kb_list_vaults 列出可投递库，等待用户确认，不要调用本工具。' +
      '不要替用户挑选目标库；即使只有一个可投递库也不要自动投稿。canWrite 不为 true 的库不要投稿。',
    parameters: {
      vaultId: {
        type: 'string',
        required: true,
        description: '用户已点名的目标 vault 标识（kb_list_vaults 获取，须 canWrite 为 true）',
      },
      content: {
        type: 'string',
        required: true,
        description: '整篇 markdown 正文（完整稿件，勿截断）',
      },
      suggestedTitle: {
        type: 'string',
        description: '可选建议标题，最多 128 字符（空白则省略）',
      },
      suggestedPath: {
        type: 'string',
        description: '可选建议在 vault 内的相对路径，最多 512 字符（空白则省略；不自动补 .md）',
      },
    },
    output: {
      schema: {
        oneOf: [
          {
            type: 'object',
            additionalProperties: false,
            description: '投稿已进收件',
            properties: {
              id: { type: 'string', required: true, description: '投稿记录 id' },
              vaultId: { type: 'string', required: true, description: '目标 vault' },
              status: { type: 'string', required: true, description: '审核状态，创建时为 pending' },
              suggestedTitle: {
                oneOf: [{ type: 'string' }, { type: 'null' }],
                description: '建议标题',
              },
              suggestedPath: {
                oneOf: [{ type: 'string' }, { type: 'null' }],
                description: '建议路径',
              },
              sha256: { type: 'string', required: true, description: '正文整篇 sha256' },
              bytes: { type: 'integer', required: true, description: '正文字节数' },
              createdAt: { type: 'string', required: true, description: '提交时间 ISO 8601' },
            },
          },
          ERROR_SCHEMA,
        ],
      },
      render(_args, value) {
        if (value.error) return textBlock(value.message);
        const title = value.suggestedTitle ? `，标题「${value.suggestedTitle}」` : '';
        const path = value.suggestedPath ? `，路径「${value.suggestedPath}」` : '';
        return textBlock(
          `投稿已进收件：${value.vaultId}（id ${value.id}，状态 ${value.status}${title}${path}）`,
        );
      },
    },
    async execute(args, exec) {
      try {
        const vaultId = typeof args.vaultId === 'string' ? args.vaultId.trim() : '';
        if (!VAULT_ID_RE.test(vaultId)) return errorOut('vaultId 非法');
        if (typeof args.content !== 'string' || args.content.length < 1) {
          return errorOut('content 不能为空（须为整篇 markdown）');
        }
        const payload = { content: args.content };
        if (typeof args.suggestedTitle === 'string') {
          const title = args.suggestedTitle.trim();
          if (title.length > 128) return errorOut('建议标题过长（上限 128 字符）');
          if (title.length > 0) payload.suggestedTitle = title;
        }
        if (typeof args.suggestedPath === 'string') {
          const rel = args.suggestedPath.trim();
          if (rel.length > 0) {
            const pathErr = validateSuggestedPath(rel);
            if (pathErr) return errorOut(pathErr);
            payload.suggestedPath = rel;
          }
        }
        const encVault = encodeURIComponent(vaultId);
        const r = await callKb(exec, `/api/kb/vaults/${encVault}/submissions`, {
          method: 'POST',
          body: payload,
          successStatuses: [201],
          httpContext: 'submit',
        });
        if (!r.ok) return errorOut(r.message);
        const parsed = parseSubmissionCreated(r.body);
        if (!parsed.ok) return errorOut(parsed.message);
        return parsed.value;
      } catch {
        return errorOut('KB 工具内部错误，请重试');
      }
    },
  };
}

/** cordis 注入：tools + skills，root insert 装配 */
const inject = ['tools', 'skills'];
const name = 'kb-tools';

/** kb-retrieval 技能正文（/kb-retrieval 或 skill 工具加载） */
const KB_RETRIEVAL_SKILL = `## 企业知识库检索工作流

当需要检索企业内部知识、规范、制度或文档时，按以下三步执行：

### 1. 列出 vault
调用 \`kb_list_vaults\` 获取当前凭据可用的知识库清单，选定一个 vaultId。
单会话单 vault，切换时重调本工具核对。

### 2. 搜索
用 \`kb_search\` 在选定 vault 内搜索。参数：
- \`vaultId\`：来自 kb_list_vaults
- \`q\`：关键词，建议用具体名词而非动词短语（中文 2-gram 分词）
- \`limit\`：返回条数上限（默认 10，最大 50）

### 3. 读取原文
将命中项的 \`path\` 传给 \`kb_read\`，获取完整 markdown 正文 + frontmatter + sha256 指纹。
sha256 用于引用溯源，确保引文可验证。

### 错误处理（检索）
- **401 凭据过期** → 告知用户重跑 \`dsh-ent start\` 刷新凭据，不自动重试
- **403 vault 未授权** → 重新调用 kb_list_vaults 核对可用清单
- **404 文档不存在** → 检查 path 是否正确，或提示 vault 索引可能未就绪
- **503 审计不可用** → 如实说明，勿重复拉取正文
- **网络不可达** → 告知用户企业服务可能离线，稍后重试

### 错误处理（投稿 kb_submit）
- **403 不可投稿** → 用 kb_list_vaults 核对 \`canWrite\`，勿向只读库投稿
- **413 submission_too_large** → 正文超限，请用户删减或拆分后再投
- **400 invalid_suggested_path** → 修正或省略 suggestedPath 后重试
- **404 vault_not_registered** → 目标库未注册或索引未就绪，联系管理员
- **401 / 503 / 网络** → 与检索链相同处理

### 注意事项
- kb_read 只支持 .md 文档，其他类型会返回 400 错误
- path 为 vault 内相对路径，禁止穿越（\`..\`）或绝对路径
- 检索词建议具体，过于宽泛的关键词命中质量低

## 投稿到收件

用户要求把对话内容整理进知识库时：

1. 若用户**未点名**目标库：调用 \`kb_list_vaults\`，只列出 \`canWrite\` 为 true 的可投递库（vaultId + 展示名），请用户确认要投到哪一个；**本轮不要**调用 \`kb_submit\`。没有可投递库时说明原因。即使只有一个可投递库，也要先列出并等待，不要自动投稿。
2. 用户点名了目标库（id 或已与 vaultId 对应的展示名）后：整理整篇 markdown，再调用 \`kb_submit\`（\`vaultId\` + \`content\`，可选 \`suggestedTitle\` / \`suggestedPath\`）。
3. 不要替用户选定目标库；只读库（\`canWrite\` 为 false）不可投稿。
4. 成功只表示进入待审收件，正式库需审核通过后才会更新。
`;

/**
 * 插件装载：注册四工具与 kb-retrieval 技能。
 * @param {{tools:{register:function}, skills:{register:function}}} ctx cordis 上下文
 */
async function apply(ctx) {
  ctx.tools.register(defineTool(kbListVaultsTool()));
  ctx.tools.register(defineTool(kbSearchTool()));
  ctx.tools.register(defineTool(kbReadTool()));
  ctx.tools.register(defineTool(kbSubmitTool()));

  ctx.skills.register({
    name: 'kb-retrieval',
    description: '企业知识库：检索（列 vault → 搜索 → 读原文）与投稿收件工作流',
    content: KB_RETRIEVAL_SKILL,
    source: 'runtime',
    invocation: { modelInvocable: true, userInvocable: true },
  });
}

export { apply, inject, name };
