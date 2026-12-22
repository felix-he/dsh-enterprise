/**
 * @file 云 home 插件安装条解析
 * @desc 精确包名（区分大小写）与已装列表判断；模糊浮层结果不参与安装判定。
 * @author felix-he
 */

export interface PublishedPluginSearchHit {
  name: string;
  displayName: string;
  version: string;
}

export type PluginInstallResolution =
  | { kind: 'empty' }
  | { kind: 'already-installed'; name: string }
  | { kind: 'not-published'; name: string }
  | { kind: 'install'; name: string };

/** 输入 trim 后为空时不应请求检索浮层 */
export function shouldOpenPluginSearchPopover(rawInput: string): boolean {
  return rawInput.trim().length > 0;
}

/**
 * 安装认输入框 trim 字符串；须与精确查找结果中某条 name 完全一致（区分大小写）
 */
export function resolvePluginInstallInput(
  rawInput: string,
  exactSearchResults: PublishedPluginSearchHit[],
  installedNames: ReadonlySet<string>,
): PluginInstallResolution {
  const name = rawInput.trim();
  if (!name) return { kind: 'empty' };
  if (installedNames.has(name)) return { kind: 'already-installed', name };
  const hit = exactSearchResults.find((r) => r.name === name);
  if (!hit) return { kind: 'not-published', name };
  return { kind: 'install', name: hit.name };
}

export function pluginInstallErrorMessage(resolution: PluginInstallResolution): string | null {
  if (resolution.kind === 'not-published') {
    return `没有已发布的插件「${resolution.name}」`;
  }
  if (resolution.kind === 'already-installed') {
    return `该 home 已安装「${resolution.name}」`;
  }
  return null;
}

export function pluginInstallSubmitDisabled(rawInput: string, resolving: boolean): boolean {
  return !rawInput.trim() || resolving;
}
