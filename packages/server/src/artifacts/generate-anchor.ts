/**
 * @file 治理端生成装配包的桌面版本锚解析
 * @desc 纯函数：有 current 下发时用该行版本；否则在已封装（enterprisePath 非空）行中取 semver 最高者。
 *   无任何已封装桌面时拒绝。console 展示锚须与服务端同一函数，经只读预览接口透出。
 * @author TraeCode
 */
import { cmpSemver } from '@dsh-enterprise/shared';

/** 锚解析所需的桌面登记行投影 */
export type GenerateAnchorRow = {
  version: string;
  enterprisePath: string | null;
  isCurrent: boolean;
};

export type ResolveGenerateAnchorResult =
  | { ok: true; desktopVersion: string; anchorSource: 'current' | 'highest-packaged' }
  | { ok: false; error: '尚无已封装的桌面安装包，请先完成桌面封装' };

/**
 * 解析生成装配包时写入 build-manifest 的桌面版本锚
 * @param rows 桌面登记行（须含 enterprisePath / isCurrent）
 */
export function resolveArtifactGenerateAnchor(
  rows: GenerateAnchorRow[],
): ResolveGenerateAnchorResult {
  const packaged = rows.filter((r) => r.enterprisePath != null);
  if (packaged.length === 0) {
    return { ok: false, error: '尚无已封装的桌面安装包，请先完成桌面封装' };
  }
  const current = rows.find((r) => r.isCurrent);
  if (current) {
    return { ok: true, desktopVersion: current.version, anchorSource: 'current' };
  }
  let best = packaged[0]!;
  for (const row of packaged) {
    if (cmpSemver(row.version, best.version) > 0) best = row;
  }
  return { ok: true, desktopVersion: best.version, anchorSource: 'highest-packaged' };
}
