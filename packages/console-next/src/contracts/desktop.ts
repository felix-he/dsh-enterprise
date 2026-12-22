/**
 * @file 桌面安装包接口契约
 * @desc 与 server desktop-packages 路由逐字段对齐。列表附带全局最新已登记装配包的适配锚
 *   latestArtifactDesktopVersion（发布 behind 拦截的比较基准）。官方最新版查询失败时 server 返回 502，
 *   控制台据此判定「官方源不可达」。写操作：纳入、手工上传（multipart 字段仅 version + exe）、
 *   发布、回退、重新封装、一键登记适配装配包。删除不在本期界面。
 * @author TraeCode
 */
import { api } from '@/api';

export type DesktopPackageStatus = 'downloading' | 'pending' | 'published' | 'failed';

export type DesktopPackageSource = 'official-auto' | 'manual-upload';

export interface DesktopPackage {
  id: string;
  version: string;
  platform: string;
  source: DesktopPackageSource;
  status: DesktopPackageStatus;
  isCurrent: boolean;
  exePath: string;
  exeSha512: string;
  exeSize: number;
  ymlData: Record<string, unknown>;
  revision: number | null;
  /** 企业包产物路径；null = 尚未封装 */
  enterprisePath: string | null;
  enterpriseSha512: string | null;
  enterpriseSize: number | null;
  createdAt: string;
  updatedAt: string;
  /** 封装观察面（单实例内存态）；未触发过封装为 null */
  packaging: { inFlight: boolean; lastError: string | null; lastFinishedAt: string | null } | null;
}

export interface DesktopPackageList {
  packages: DesktopPackage[];
  latestArtifactDesktopVersion: string | null;
  serverUrl: string | null;
}

export interface OfficialCurrent {
  version: string;
  source: DesktopPackageSource;
  status: DesktopPackageStatus;
  sha512: string;
  size: number;
}

export interface OfficialLatest {
  official: {
    version: string;
    sha512: string;
    size: number;
    releaseDate: string;
    fileName: string;
  };
  current: OfficialCurrent | null;
  comparison: 'can-include' | 'in-sync' | 'behind';
  checkedAt: string;
}

export interface IncludeResult {
  version: string;
  status: string;
  idempotent?: boolean;
}

export interface UploadResult {
  version: string;
  status: 'pending';
  sha512: string;
  size: number;
}

export interface PublishResult {
  version: string;
  status: 'published';
  isCurrent: true;
  permalink: { current: string; version: string };
}

export interface RollbackResult {
  version: string;
  status: 'published';
  isCurrent: true;
  notice: string;
}

export interface RegisterAdaptedResult {
  artifactId: string;
  version: string;
  desktopVersion: string;
  manifestSha256: string;
  idempotent?: boolean;
}

export interface RepackageResult {
  version: string;
  revision: number;
  path: string;
  sha512: string;
  size: number;
}

function versionAction(version: string, action: string): string {
  return `/api/admin/desktop-packages/${encodeURIComponent(version)}/${action}`;
}

export function listDesktopPackages(signal?: AbortSignal) {
  return api<DesktopPackageList>('/api/admin/desktop-packages', { signal });
}

export function getOfficialLatest(signal?: AbortSignal) {
  return api<OfficialLatest>('/api/admin/desktop-packages/official-latest', { signal });
}

/** 纳入官方最新版。version 缺省时由服务端取官方 feed 的最新版；已登记则幂等，不重复下载 */
export function includeOfficial(version?: string) {
  return api<IncludeResult>('/api/admin/desktop-packages/official-include', {
    method: 'POST',
    body: version ? { version } : {},
  });
}

/** 手工上传历史版本。服务端实算 SHA-512，来源固定 manual-upload，登记后异步封装 */
export function uploadDesktopPackage(version: string, exe: File) {
  const body = new FormData();
  body.append('version', version);
  body.append('exe', exe);
  return api<UploadResult>('/api/admin/desktop-packages/upload', { method: 'POST', body });
}

export function publishDesktopPackage(version: string) {
  return api<PublishResult>(versionAction(version, 'publish'), { method: 'POST' });
}

export function rollbackDesktopPackage(version: string) {
  return api<RollbackResult>(versionAction(version, 'rollback'), { method: 'POST' });
}

/** 服务端自建并登记适配该桌面版本的装配包，解除发布 behind 拦截 */
export function registerAdaptedArtifact(version: string) {
  return api<RegisterAdaptedResult>(versionAction(version, 'register-adapted-artifact'), {
    method: 'POST',
  });
}

/** 同版本企业包重新封装：修订号 +1，产物替换（同步，约十数秒） */
export function repackageDesktopPackage(version: string) {
  return api<RepackageResult>(versionAction(version, 'repackage'), { method: 'POST' });
}
