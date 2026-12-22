/**
 * @file 服务端单测配置
 * @desc 排除运行时数据目录：data/ 下是共享开发库落盘与 dogfood 会话物化的企业 home
 *   （含发行物整包副本）——副本内的 vendored 守卫测试缺相对源路径，扫作源码必假失败；
 *   运行时数据永不属于仓库测试面。默认排除清单（node_modules/dist 等）原样保留。
 * @author felix-he
 */
import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, 'data/**'],
  },
});
