/**
 * @file 开发期强制状态参数
 * @desc 研发标准 §5.5：开发期可通过 URL ?state=loading|empty|error|403 强制页面进入指定状态，
 *       用于与原型做视觉核对；生产构建必须被消除——首行 import.meta.env.DEV 判定经 Vite define
 *       替换为 false 后，读取分支成为死代码被 tree-shake 掉。
 *       HashRouter 下参数位于 hash 内（#/x?state=loading），优先读 hash 查询段，其次读 location.search
 * @author TraeCode
 */

export type ForcedState = 'loading' | 'empty' | 'error' | '403';

/** 读取 ?state= 强制状态；非 DEV 或值不合法返回 null */
export function readForcedState(): ForcedState | null {
  if (!import.meta.env.DEV) return null;
  const hash = window.location.hash;
  const hashQuery = hash.includes('?') ? hash.slice(hash.indexOf('?')) : '';
  const raw =
    new URLSearchParams(hashQuery).get('state') ??
    new URLSearchParams(window.location.search).get('state');
  if (raw === 'loading' || raw === 'empty' || raw === 'error' || raw === '403') return raw;
  return null;
}
