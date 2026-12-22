/**
 * @file 云 home 登记持久化
 * @desc JSON 落盘于监督进程数据目录，不经由控制面数据库。
 * @author felix-he
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CloudHomeRecord } from './types.js';

const FILE_NAME = 'cloud-homes.json';

export class RegistryStore {
  /** 绑定监督进程数据目录 */
  constructor(private readonly dataDir: string) {}

  /** 登记 JSON 文件绝对路径 */
  private filePath(): string {
    return join(this.dataDir, FILE_NAME);
  }

  /** 确保数据目录存在 */
  private ensureDir(): void {
    mkdirSync(this.dataDir, { recursive: true });
  }

  /** 读取全部登记 */
  loadAll(): CloudHomeRecord[] {
    const path = this.filePath();
    try {
      const raw = readFileSync(path, 'utf8');
      const parsed = JSON.parse(raw) as { homes?: CloudHomeRecord[] };
      if (!Array.isArray(parsed.homes)) return [];
      return parsed.homes.map((home) => ({
        ...home,
        runningVersion: home.runningVersion ?? null,
      }));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw err;
    }
  }

  /** 原子写回全部登记 */
  saveAll(homes: CloudHomeRecord[]): void {
    this.ensureDir();
    const path = this.filePath();
    const tmp = `${path}.tmp`;
    writeFileSync(tmp, JSON.stringify({ homes }, null, 2), 'utf8');
    renameSync(tmp, path);
  }

  /** 按用户名读取一条登记 */
  get(username: string): CloudHomeRecord | null {
    return this.loadAll().find((h) => h.username === username) ?? null;
  }

  /** 插入或更新一条登记并落盘 */
  upsert(record: CloudHomeRecord): void {
    const all = this.loadAll();
    const idx = all.findIndex((h) => h.username === record.username);
    if (idx >= 0) all[idx] = record;
    else all.push(record);
    this.saveAll(all);
  }
}
