/**
 * @file 红线扫描器
 * @desc 对发行物目录断言无运行时状态、凭据和个人开发痕迹。纯净构建下本扫描是最后防线。
 *   知识库正文没有通用文件特征，靠构建源不含数据，preset 入库再审一次。
 * @author felix-he
 */
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export interface RedlineViolation {
  path: string; // 相对发行物根的 POSIX 路径
  rule: string; // 违反的规则名（错误信息面向使用者，给指引）
}

// home 顶层运行时状态目录（官方 .gitignore 同口径）
const TOPLEVEL_DIRS = new Set([
  'sessions',
  'storages',
  'attachments',
  'llm-deepseek',
  'web',
  '.git',
]);
// 任意深度的运行时状态目录（profile 内混入物）
const ANYWHERE_DIRS = new Set(['.mnemon', '.plugin-manager', '.dsh-module-fallback']);
// 任意深度的凭据/身份/设置文件
const ANYWHERE_FILES = new Set([
  '.credentials.yaml',
  '.anonymous-user-id',
  'settings.yaml',
  'settings.yaml.imported',
]);
// 写入器备份目录前缀（profiles/*/.backup-*/）
const BACKUP_PREFIX = '.backup-';

function walk(dir: string, rel: string, violations: RedlineViolation[]): void {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const relPath = rel === '' ? name : `${rel}/${name}`;
    const st = statSync(full);
    if (st.isDirectory()) {
      if (rel === '' && TOPLEVEL_DIRS.has(name)) {
        violations.push({ path: relPath, rule: '运行时状态目录（顶层）' });
        continue; // 不再深入
      }
      if (ANYWHERE_DIRS.has(name)) {
        violations.push({ path: relPath, rule: 'profile 内运行时状态目录' });
        continue;
      }
      if (name.startsWith(BACKUP_PREFIX)) {
        violations.push({ path: relPath, rule: '写入器备份目录' });
        continue;
      }
      walk(full, relPath, violations);
    } else if (ANYWHERE_FILES.has(name)) {
      violations.push({ path: relPath, rule: '凭据/身份/设置文件' });
    }
  }
}

/**
 * 扫描发行物目录的红线违规
 * @param dir 发行物根目录
 * @returns 违规清单（空即通过）
 */
export function scanRedline(dir: string): RedlineViolation[] {
  const violations: RedlineViolation[] = [];
  walk(dir, '', violations);
  return violations;
}
