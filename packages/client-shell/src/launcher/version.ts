/**
 * @file 构建期注入的启动器自烙版本
 * @desc 供自举更新比对：'<desktopVersion>-r<revision>' 形态。dev/tsx 形态为哨兵值
 *   （isLauncherSealed=false → 自举更新跳过，dev 无 exe 自替换语义）；企业封装时经
 *   server build.ts onLoad 插件替换哨兵字符串字面量（机制同 inlinePemPlugin：
 *   源码哨兵 + 构建期替换 + 替换未命中 fail-fast）。
 * @author felix-he
 */
export const LAUNCHER_VERSION = '__LAUNCHER_VERSION__';
export const isLauncherSealed = LAUNCHER_VERSION !== '__LAUNCHER_VERSION__';
