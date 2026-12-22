/**
 * postject@1.0.0-alpha.6 的最小 TS 类型声明（SEA exe 资源注入）。
 * @file postject 类型声明
 * @desc postject@1.0.0-alpha.6 未随包发布 TS 类型声明（package.json 无 types 字段），
 *   按 dist/api.js 实际 API 声明本仓库用到的最小面（仅 build.ts 消费）。
 * @author felix-he
 */
declare module 'postject' {
  export function inject(
    filename: string,
    resourceName: string,
    resourceData: Buffer,
    options?: {
      overwrite?: boolean;
      sentinelFuse?: string;
      machoSegmentName?: string;
    },
  ): Promise<void>;
}
