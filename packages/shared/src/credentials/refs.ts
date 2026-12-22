/**
 * @file 企业 home 凭据 refs 写入
 * @desc `.credentials.yaml` 顶层 refs 单键注入与删除；值不得写入日志。
 * @author felix-he
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * refs 单键注入：文件不存在则建最小结构；键已存在则整行替换；有 refs 段则并入段尾。
 */
export function injectCredentialRef(path: string, refKey: string, value: string): void {
  const KEY = `  ${refKey}:`;
  if (!existsSync(path)) {
    writeFileSync(path, `version: 1\nrecords: {}\nrefs:\n${KEY} ${value}\n`, 'utf8');
    return;
  }
  const lines = readFileSync(path, 'utf8').split('\n');
  const idx = lines.findIndex((l) => l.startsWith(KEY));
  if (idx >= 0) {
    lines[idx] = `${KEY} ${value}`;
    writeFileSync(path, lines.join('\n'), 'utf8');
  } else {
    const refsIdx = lines.findIndex((l) => l === 'refs:');
    if (refsIdx >= 0) {
      let insertAt = refsIdx + 1;
      while (insertAt < lines.length && (lines[insertAt] ?? '').startsWith('  ')) insertAt++;
      lines.splice(insertAt, 0, `${KEY} ${value}`);
    } else {
      const lastRecord = lines
        .map((l, i) => ({ l, i }))
        .filter((x) => !x.l.startsWith('#'))
        .at(-2);
      const insertAt = lastRecord ? lastRecord.i + 1 : lines.length;
      lines.splice(insertAt, 0, 'refs:', `${KEY} ${value}`);
    }
    writeFileSync(path, lines.join('\n'), 'utf8');
  }
}

/** refs 单键删除；缺文件或缺键时幂等无操作 */
export function removeCredentialRef(path: string, refKey: string): void {
  if (!existsSync(path)) return;
  const lines = readFileSync(path, 'utf8').split('\n');
  const idx = lines.findIndex((l) => l.startsWith(`  ${refKey}:`));
  if (idx < 0) return;
  lines.splice(idx, 1);
  writeFileSync(path, lines.join('\n'), 'utf8');
}

export interface CloudHomeCredentialRefs {
  enterpriseKb?: string;
  enterpriseSubmit?: string;
  enterpriseExtensionSubmit?: string;
}

/** 云 home 拉起前三类企业凭据 refs；不写 DEEPSEEK_API_KEY */
export function applyCloudHomeCredentialRefs(homeDir: string, refs: CloudHomeCredentialRefs): void {
  const credPath = join(homeDir, '.credentials.yaml');
  if (refs.enterpriseKb) injectCredentialRef(credPath, 'ENTERPRISE_KB', refs.enterpriseKb);
  else removeCredentialRef(credPath, 'ENTERPRISE_KB');
  if (refs.enterpriseSubmit)
    injectCredentialRef(credPath, 'ENTERPRISE_SUBMIT', refs.enterpriseSubmit);
  else removeCredentialRef(credPath, 'ENTERPRISE_SUBMIT');
  if (refs.enterpriseExtensionSubmit) {
    injectCredentialRef(credPath, 'ENTERPRISE_EXTENSION_SUBMIT', refs.enterpriseExtensionSubmit);
  } else removeCredentialRef(credPath, 'ENTERPRISE_EXTENSION_SUBMIT');
}
