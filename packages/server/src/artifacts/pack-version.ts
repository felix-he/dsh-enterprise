/**
 * @file 开发机装配包版本与桌面锚
 * @desc 版本号来自已登录会话读到的最新已登记版本，补丁位加一；没有已登记版本时为 0.1.0。
 *   桌面版本锚必须由命令显式传入，不读本机 runtime.json，不烙空锚。
 * @author felix-he
 */
import { nextArtifactVersion } from '../desktop-packages/decisions.js';

/** 开发机打包与治理端权益清单使用的装配包标识 */
export const PACK_ARTIFACT_ID = 'ent-distro';

const DESKTOP_VERSION_RE = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

/**
 * 从命令行读取 --desktop-version。缺省、空值或不是 semver 时抛出，不回落到环境变量
 * @param argv process.argv 去掉 node 与脚本路径之后的参数
 * @returns 桌面版本锚
 */
export function readDesktopVersionArg(argv: string[]): string {
  const index = argv.indexOf('--desktop-version');
  const value = index >= 0 ? argv[index + 1] : undefined;
  if (!value || value.startsWith('-') || !DESKTOP_VERSION_RE.test(value)) {
    throw new Error(
      '必须显式传入治理端当前已发布的桌面版本：--desktop-version <版本>。不读取本机 runtime.json。',
    );
  }
  return value;
}

/**
 * 由最新装配包查询的 HTTP 结果得到下一版本号
 * @param status HTTP 状态码
 * @param version 200 响应里的 version；404 时忽略
 * @returns 下一装配包版本
 * @throws 未登录、非 200/404，或 200 缺少 version
 */
export function versionFromLatestResponse(status: number, version: string | null): string {
  if (status === 404) return nextArtifactVersion(null);
  if (status === 401) throw new Error('未登录或登录已过期，请先执行 dsh-ent login。');
  if (status !== 200 || !version) {
    throw new Error(`查询最新装配包失败（${status}）。`);
  }
  return nextArtifactVersion(version);
}
