/**
 * 扩展打包器类型声明（src/extension-pack.js 的 TS 面）。
 * @file 扩展打包器类型声明
 * @desc 供服务端 TS 消费方 import；实现为自包含零依赖 src/extension-pack.js，
 *   企业插件运行时消费时同文件 verbatim vendor 进插件 lib/
 * @author felix-he
 */
export declare const MAX_EXTENSION_BYTES: number;

export interface PluginPackResult {
  tarBuffer: Buffer;
  sha256: string;
  fileCount: number;
  mainName: string;
  mainVersion: string;
}

export interface SkillPackResult {
  tarBuffer: Buffer;
  sha256: string;
  fileCount: number;
  skillName: string;
}

export declare function packPluginSource(
  mainDir: string,
  siblings?: string[],
  options?: { maxBytes?: number },
): PluginPackResult;
export declare function packSkillDir(
  skillDir: string,
  options?: { maxBytes?: number },
): SkillPackResult;
