/**
 * 打包器类型声明（lib/pack.js 的 TS 面）。
 * @file 打包器类型声明
 * @desc 供服务端登记脚本等 TS 消费方 import；实现为自包含 lib/pack.js
 * @author felix-he
 */
export declare const MAX_BUNDLE_BYTES: number;

export interface ValidateResult {
  ok: boolean;
  reason?: string;
  patchYaml?: string;
}

export declare function validateBundleDir(dir: string, presetId: string): ValidateResult;

export declare function rewritePatchYaml(yaml: string): { yaml: string; changed: boolean };

export interface PackedBundle {
  tarBuffer: Buffer;
  patchYaml: string;
  sha256: string;
  fileCount: number;
}

export declare function packBundle(
  dir: string,
  presetId: string,
  options?: { maxBytes?: number },
): PackedBundle;
