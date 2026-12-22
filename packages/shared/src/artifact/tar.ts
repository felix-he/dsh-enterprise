/**
 * @file tar 归档
 * @desc `tar` npm 包（07 选型表扩充项）——发行物/bundle 的传输容器；portable: true 归一化元数据
 *   （跨平台一致性）
 * @author felix-he
 */
import * as tar from 'tar';

/**
 * 打包目录为 tar 归档
 * @param dir 源目录（tar 根）
 * @param tarPath 产物 tar 路径
 */
export async function packTar(dir: string, tarPath: string): Promise<void> {
  await tar.c({ file: tarPath, cwd: dir, portable: true }, ['.']);
}

/**
 * 解包 tar 归档到目录
 * @param tarPath tar 文件路径
 * @param dir 解包目标目录
 */
export async function extractTar(tarPath: string, dir: string): Promise<void> {
  await tar.x({ file: tarPath, cwd: dir });
}
