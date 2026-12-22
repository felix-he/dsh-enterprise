/**
 * @file 待审合入路径状态
 * @desc 由当前路径和正式库对照结果决定新建、覆盖或路径无效。
 * @author felix-he
 */

export type MergeDisposition = 'empty' | 'pending' | 'invalid' | 'create' | 'overwrite';

/**
 * 合入路径相对正式库的状态。
 * 路径空白时不发对照；对照未返回前为 pending；formal 为 null 表示路径无法写入。
 * @param path 合入路径
 * @param formal 正式库对照；路径非法时为 null
 * @param settled 当前路径的对照是否已经返回
 * @returns 空路径、等待对照、路径无效、新建或覆盖
 */
export function mergeDisposition(
  path: string,
  formal: { exists: boolean } | null,
  settled: boolean,
): MergeDisposition {
  if (!path.trim()) return 'empty';
  if (!settled) return 'pending';
  if (!formal) return 'invalid';
  return formal.exists ? 'overwrite' : 'create';
}

/** 底栏状态标签；空路径与等待对照时不展示 */
export function mergeDispositionLabel(disposition: MergeDisposition): string | null {
  if (disposition === 'create') return '新建';
  if (disposition === 'overwrite') return '覆盖';
  if (disposition === 'invalid') return '路径无效';
  return null;
}

/**
 * 对照视图在没有正式稿时的说明。等待对照或已有正式稿时不另加说明。
 * @param disposition 合入路径状态
 * @returns 说明文案；无需说明时为 null
 */
export function compareAbsenceNote(disposition: MergeDisposition): string | null {
  if (disposition === 'invalid') return '合入路径无法对照正式库';
  if (disposition === 'create') return '正式库无此路径，通过后将新建';
  return null;
}
