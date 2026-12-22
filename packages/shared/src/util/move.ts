/**
 * @file 目录移动
 * @desc 同卷 rename，跨卷（EXDEV/EPERM）回退递归复制 + 删源。Windows 跨盘 rename 实测抛 EPERM
 *   （非标准 EXDEV），两种都捕获
 * @author felix-he
 */
import { cp, rename, rm } from 'node:fs/promises';

/**
 * 移动目录（同卷 rename；跨卷 EXDEV/EPERM 回退递归复制 + 删源）
 * @param src 源目录
 * @param dest 目标目录
 */
export async function moveDir(src: string, dest: string): Promise<void> {
  try {
    await rename(src, dest);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'EXDEV' || code === 'EPERM') {
      await cp(src, dest, { recursive: true });
      await rm(src, { recursive: true, force: true });
      return;
    }
    throw err;
  }
}
