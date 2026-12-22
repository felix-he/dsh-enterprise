/**
 * @file 环境变量加载（dotenv 引导）
 * @desc 配置集中在仓库根 .env（见 .env.example）；文件不存在时回退进程环境。
 *   本模块必须先于任何读取 process.env 的模块被 import（dotenv 幂等，重复导入无害）。
 * @author felix-he
 */
import { fileURLToPath } from 'node:url';
import { config } from 'dotenv';

config({ path: fileURLToPath(new URL('../../../.env', import.meta.url)) });
