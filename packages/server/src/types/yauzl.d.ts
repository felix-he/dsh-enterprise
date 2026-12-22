/**
 * yauzl@3.4.0 的最小 TS 类型声明（promise 形态）。
 * @file yauzl 类型声明
 * @desc yauzl@3.4.0 未随包发布 TS 类型声明（package.json 无 types 字段），
 *   按 README 实际 API 声明本仓库用到的最小面（仅 extractZipPackage 消费）。
 * @author felix-he
 */
declare module 'yauzl' {
  export interface Entry {
    fileName: string;
    uncompressedSize: number;
    externalFileAttributes: number;
  }

  export interface ZipFile {
    eachEntry(): AsyncIterable<Entry>;
    openReadStreamPromise(entry: Entry): Promise<import('node:stream').Readable>;
  }

  export function fromBufferPromise(
    buffer: Buffer,
    options?: { strictFileNames?: boolean },
  ): Promise<ZipFile>;
}
