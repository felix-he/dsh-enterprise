/**
 * @file KCT 与企业服务地址读取
 * @desc packages/enterprise-plugins/kb-tools/lib/index.js 完全镜像：两插件同源同信任面，行级解析
 *   正则、取值路径、缓存/失效语义逐行一致。壳注入形态对齐 client-shell sync.ts injectApiKey /
 *   start.ts injectKct 先例：$DSH_HOME/.credentials.yaml 顶层 refs 段下两空格缩进键值行（受控
 *   格式，行级正则足够、不引 yaml 库）。凭据纪律：KCT 仅存本模块闭包内存，不进日志 / 错误消息 /
 *   RPC 返回值；唯一磁盘落点 = $DSH_HOME/.credentials.yaml 顶层 refs.ENTERPRISE_KB（壳 start 时
 *   注入）。为可测试性做成工厂：env / homedir / 文件系统读取均可注入；lib/index.js 以默认注入
 *   装配运行时单例
 * @author felix-he
 */
/* global process */
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

// 行级正则：行首恰好两空格缩进的 ENTERPRISE_KB 键（零缩进 / 更深缩进 / 其他键均不命中）
const KCT_LINE_RE = /^ {2}ENTERPRISE_KB:[ \t]*(\S+)[ \t]*$/;

/**
 * 创建配置读取器（KCT 与 serverUrl；依赖可注入，供单测）
 * @param {{env?: object, homedir?: Function, exists?: Function, read?: Function}} [overrides] 依赖注入项（缺省用运行时默认）
 * @returns {{readKct: Function, invalidateKct: Function, readServerUrl: Function}} 配置读取器
 */
function createConfigReader(overrides = {}) {
  const env = overrides.env ?? process.env;
  const homeOf = overrides.homedir ?? homedir;
  const exists = overrides.exists ?? existsSync;
  const read = overrides.read ?? readFileSync;
  // 闭包缓存（镜像 kb-tools 模块级变量语义）：
  //   kctCache：string = 已缓存凭据；undefined = 未读或已失效（401 后经 invalidateKct 置回，
  //     用户重跑 dsh-ent start 刷新凭据后无需重启桌面即自愈）；未配置态不缓存（每次重读，
  //     start 补注入后立即可用）。凭据值只存在于该内存变量与请求头中。
  //   serverUrlCache：读成功缓存；配置缺失/损坏不缓存（下次调用重试）。
  let kctCache;
  let serverUrlCache;

  function readKct() {
    if (kctCache !== undefined) return kctCache;
    const home = env.DSH_HOME;
    if (!home) return null; // 无 DSH_HOME（非企业壳拉起）→ 视同未配置
    try {
      const path = join(home, '.credentials.yaml');
      if (exists(path)) {
        for (const line of read(path, 'utf8').split('\n')) {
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

  // 401（凭据失效）后置回未读态：下次调用重读文件，重跑 start 换发即自愈
  function invalidateKct() {
    kctCache = undefined;
  }

  // serverUrl 解析（对齐 client-shell/src/config.ts 的 SHELL_DIR 语义）：
  // config.json 位于壳根目录：DSH_ENT_DIR 优先；未设则从 DSH_HOME 父目录推导
  // （HOME_DIR = SHELL_DIR/home，桌面进程经 start 注入 DSH_HOME）；再退回默认 ~/.dsh-enterprise。
  function readServerUrl() {
    if (serverUrlCache !== undefined) return serverUrlCache;
    const shellDir =
      env.DSH_ENT_DIR ??
      (env.DSH_HOME ? dirname(env.DSH_HOME) : undefined) ??
      join(homeOf(), '.dsh-enterprise');
    try {
      const cfg = JSON.parse(read(join(shellDir, 'config.json'), 'utf8'));
      if (typeof cfg.serverUrl === 'string' && cfg.serverUrl) {
        serverUrlCache = cfg.serverUrl.replace(/\/+$/, ''); // 防御性去尾斜杠，拼路径统一
        return serverUrlCache;
      }
    } catch {
      // 配置缺失/损坏 → 未配置（不缓存）
    }
    return null;
  }

  return { readKct, invalidateKct, readServerUrl };
}

export { createConfigReader };
