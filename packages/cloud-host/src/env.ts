/**
 * @file 监督进程环境变量加载
 * @desc 与控制面共用仓库根 .env；文件不存在时沿用进程已有环境。
 *   必须先于读取 process.env 的模块被 import。
 * @author felix-he
 */
import { fileURLToPath } from 'node:url';
import { config } from 'dotenv';

config({ path: fileURLToPath(new URL('../../../.env', import.meta.url)) });
