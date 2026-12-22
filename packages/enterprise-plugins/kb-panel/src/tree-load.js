/**
 * @file 阅读目录的重拉结果
 * @desc 有缓存时先保留菜单；请求失败不把已经画出的目录盖成错误。
 * @author felix-he
 */

/**
 * 目录请求结束后应呈现的菜单。
 * 无缓存且失败时菜单保持空并给出错误；有缓存且失败时沿用缓存；成功时采用响应中的 tree。
 * @param {unknown[] | undefined} cached 当前库已缓存的目录；没有缓存时为 undefined
 * @param {{ ok: boolean, value?: { tree?: unknown }, error?: { code?: string, message?: string } }} result 通道返回
 * @returns {{ nodes: unknown[] | undefined, error: { code?: string, message?: string } | null, store: boolean }} nodes 为应呈现的目录；error 非空时不改菜单；store 为真时写回缓存
 */
export function resolveTreeLoad(cached, result) {
  if (!result.ok) {
    if (cached) return { nodes: cached, error: null, store: false };
    return { nodes: undefined, error: result.error ?? null, store: false };
  }
  const nodes = Array.isArray(result.value?.tree) ? result.value.tree : [];
  return { nodes, error: null, store: true };
}
