/**
 * @file 本机环境读取
 * @desc 提交链路的环境半：路径存在性判定、提交凭据 ENTERPRISE_EXTENSION_SUBMIT 与企业
 *   服务地址解析。凭据纪律：token 仅存本模块内存变量，不进 stdout/日志/错误消息/返回值；
 *   唯一磁盘落点为 $DSH_HOME/.credentials.yaml 顶层 refs.ENTERPRISE_EXTENSION_SUBMIT
 *   （壳 start 时注入）。读取成功即缓存；未配置/读取失败不缓存（每次调用重读，配置就位即
 *   自愈）。凭据失效由 http 层调 invalidateSubmitToken 置回未读态——用户重跑 dsh-ent
 *   start 刷新后无需重启桌面。
 * @author felix-he
 */
/* global process */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

// ── 存在性判定（仅确认入口可读且为目录/常规文件）──────────────────────────
export function isDirectory(path) {
  let st;
  try {
    st = statSync(path);
  } catch {
    st = undefined;
  }
  return Boolean(st?.isDirectory());
}

export function isFile(path) {
  let st;
  try {
    st = statSync(path);
  } catch {
    st = undefined;
  }
  return Boolean(st?.isFile());
}

// ── ENTERPRISE_EXTENSION_SUBMIT 读取（行级解析 .credentials.yaml，不引 yaml 库）──
const TOKEN_LINE_RE = /^ {2}ENTERPRISE_EXTENSION_SUBMIT:[ \t]*(\S+)[ \t]*$/;
let tokenCache;

export function readExtensionSubmitToken() {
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

// 凭据失效置回未读态（401 后由 http 层调用）
export function invalidateSubmitToken() {
  tokenCache = undefined;
}

// ── serverUrl 解析（DSH_ENT_DIR → DSH_HOME 父目录 → 用户主目录回退）────────
let serverUrlCache;

export function readServerUrl() {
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
