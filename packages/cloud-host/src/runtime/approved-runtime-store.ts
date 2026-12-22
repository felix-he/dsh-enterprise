/**
 * @file 云端已批准官方运行时版本
 * @desc 保存批准版本与验收产物标识，兼容只记录版本号的已有状态。
 * @author felix-he
 */
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { VerifiedRuntime } from './preparation.js';

const FILE_NAME = 'approved-runtime.json';

export interface ApprovedRuntimeRecord {
  desktopVersion: string;
  verified?: VerifiedRuntime;
}

export class ApprovedRuntimeStore {
  /** 绑定监督进程数据目录 */
  constructor(private readonly dataDir: string) {}

  /** 已批准运行时 JSON 文件路径 */
  private filePath(): string {
    return join(this.dataDir, FILE_NAME);
  }

  /** 确保数据目录存在 */
  private ensureDir(): void {
    mkdirSync(this.dataDir, { recursive: true });
  }

  /** 读取已批准版本；无记录时返回 null */
  load(): ApprovedRuntimeRecord | null {
    const path = this.filePath();
    try {
      const raw = readFileSync(path, 'utf8');
      const parsed = JSON.parse(raw) as Partial<ApprovedRuntimeRecord>;
      if (typeof parsed.desktopVersion !== 'string' || parsed.desktopVersion.trim() === '') {
        return null;
      }
      return {
        desktopVersion: parsed.desktopVersion.trim(),
        ...(parsed.verified ? { verified: parsed.verified } : {}),
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
  }

  /** 原子写入已批准版本 */
  save(record: ApprovedRuntimeRecord): void {
    this.ensureDir();
    const path = this.filePath();
    const tmp = `${path}.tmp`;
    writeFileSync(tmp, JSON.stringify(record, null, 2), 'utf8');
    renameSync(tmp, path);
  }

  /** 清除已批准记录（单测） */
  clear(): void {
    try {
      unlinkSync(this.filePath());
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
  }
}
