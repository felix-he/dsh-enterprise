/**
 * @file 市场插件 profile
 * @desc 官方插件 profile 字面量纪律：仅接受 desktop 与 web；缺省或未传等同 desktop。
 *   安装域非法 profile 失败闭合（不拼路径、不执行 CLI）；读回与目录探测遇非法 profile
 *   与目录不存在同形（空结果，不抛出）。会话内工具无显式参数时从进程 argv 的
 *   --profile 后一令牌解析（仅 web/desktop 采信，否则 desktop）。
 * @author felix-he
 */
/* global process */
import { join } from 'node:path';

export const DEFAULT_MARKET_PROFILE = 'desktop';

/** profile 字面量是否允许参与安装或路径拼接 */
export function isMarketProfile(profile) {
  return profile === 'desktop' || profile === 'web';
}

/**
 * 库函数 profile 入参归一：缺省 → desktop；合法字面量原样；其余 → null（读回空结果信号）
 * @param profile 显式 profile（可缺省）
 * @returns 合法字面量、缺省 desktop，或 null 表示读回空结果
 */
export function resolveMarketProfileParam(profile) {
  if (profile === undefined || profile === null) return DEFAULT_MARKET_PROFILE;
  if (typeof profile !== 'string') return null;
  return isMarketProfile(profile) ? profile : null;
}

/**
 * 安装域 profile：缺省 → desktop；非法 → null（调用方须失败闭合）
 * @param profile 显式 profile（可缺省）
 */
export function coerceInstallProfile(profile) {
  if (profile === undefined || profile === null) return DEFAULT_MARKET_PROFILE;
  if (typeof profile !== 'string') return null;
  return isMarketProfile(profile) ? profile : null;
}

/** 从当前进程 argv 解析 --profile 后一令牌（仅 web/desktop 采信） */
export function resolveArgvMarketProfile() {
  const argv = process.argv;
  for (let i = 0; i < argv.length - 1; i++) {
    if (argv[i] === '--profile') {
      const token = argv[i + 1];
      return isMarketProfile(token) ? token : DEFAULT_MARKET_PROFILE;
    }
  }
  return DEFAULT_MARKET_PROFILE;
}

/**
 * 会话内工具 profile：显式字面量优先，否则 argv，否则 desktop
 * @param explicitProfile 工具层显式 profile（当前工具面无该参数，预留同库函数纪律）
 */
export function resolveToolMarketProfile(explicitProfile) {
  if (isMarketProfile(explicitProfile)) return explicitProfile;
  return resolveArgvMarketProfile();
}

/** $DSH_HOME/profiles/<profile>/node_modules；非法 profile → null */
export function pluginNodeModulesRoot(dshHome, profile) {
  const resolved = resolveMarketProfileParam(profile);
  if (resolved === null) return null;
  return join(dshHome, 'profiles', resolved, 'node_modules');
}

/** 给模型/用户可见的相对路径标签（缺省 desktop） */
export function profilePluginsPathLabel(profile) {
  const resolved = resolveMarketProfileParam(profile) ?? DEFAULT_MARKET_PROFILE;
  return `profiles/${resolved}/node_modules`;
}
