/**
 * @file 云 home web profile link 路径
 * @desc profiles/web 内 package.json 的 link: 须为相对路径，容器内 DSH_HOME 可解析。
 * @author felix-he
 */
import { resolve } from 'node:path';

/** 自 profiles/web 指向 enterprise 下实目录的 link 值（正斜杠） */
export function webProfileEnterpriseLink(kind: 'plugins' | 'presets', dirName: string): string {
  return `link:../../enterprise/${kind}/${dirName}`;
}

/** 将 web profile 中的 link 值解析为 home 内绝对路径（测试与校验） */
export function resolveWebProfileLink(homeDir: string, linkValue: string): string {
  const rel = linkValue.startsWith('link:') ? linkValue.slice('link:'.length) : linkValue;
  return resolve(homeDir, 'profiles', 'web', rel);
}
