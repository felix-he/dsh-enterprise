/**
 * @file 结构裁剪写入 desktop cordis.patch.yml
 * @desc ADR-013：委托 applyEnterpriseDesktopPatch，仅写 trim 声明 id
 * @author felix-he
 */
import type { TrimProfile } from '../artifact/builder.js';
import { applyEnterpriseDesktopPatch } from './apply-enterprise-patch.js';

/**
 * 将装配包结构裁剪声明写入本机 desktop `cordis.patch.yml`
 * @param patchPath desktop `cordis.patch.yml` 路径
 * @param trim 结构裁剪声明（与装配包根 `trim-profile.json` 同形）
 */
export function applyStructuralTrim(patchPath: string, trim: TrimProfile): void {
  applyEnterpriseDesktopPatch(patchPath, { trim, suiteInserts: [] });
}

export { renderPatchEntry, resolveTrimPatches } from './trim-patch-render.js';
