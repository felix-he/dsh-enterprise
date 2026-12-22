/**
 * @file 云端运行时准备
 * @desc 按已发布版本串行验收，落盘记录实际镜像、安装结果与装配包。
 * @author Codex
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DockerRunner } from '../container/engine.js';
import { cloudHostRuntimePresent } from '../config.js';
import type { RuntimeInstallPort } from './runtime-install.js';
import { isSafeDesktopVersionSegment, runtimeVersionHostDir } from './version-dir.js';

export type RuntimePreparationError =
  | 'runtime_image_missing'
  | 'runtime_install_failed'
  | 'install_version_mismatch'
  | 'probe_control_plane_unavailable'
  | 'probe_artifact_missing'
  | 'probe_artifact_changed'
  | 'probe_materialize_failed'
  | 'probe_web_failed';

export type RuntimePreparationStatus =
  | { status: 'pending' | 'preparing' | 'ready' }
  | { status: 'failed'; error: RuntimePreparationError };

export interface PublishedCloudReleases {
  versions: string[];
  artifactSha256: string | null;
}

export interface VerifiedRuntime {
  imageId: string;
  lockSha256: string;
}

interface PreparationTarget {
  imageId: string | null;
  artifactSha256: string | null;
  probeRevision: number;
}

type PreparationRecord = PreparationTarget &
  ({ status: 'ready'; lockSha256: string } | { status: 'failed'; error: RuntimePreparationError });

/** 仅当验收判定或启动约定改变时递增，旧结果随后重新验证。 */
const PROBE_REVISION = 3;

export interface RuntimePreparationPort {
  status(version: string, artifactSha256: string | null): RuntimePreparationStatus;
  retry(version: string): void;
  verified(version: string, artifactSha256: string | null): Promise<VerifiedRuntime | null>;
}

interface RuntimePreparationDeps {
  dataDir: string;
  runtimeRoot: string;
  dockerImage: string;
  runDocker: DockerRunner;
  install: RuntimeInstallPort;
  listReleases: () => Promise<PublishedCloudReleases>;
  probe: (runtimeDir: string, imageId: string, artifactSha256: string) => Promise<void>;
}

/** 标识安装时锁定的依赖树，防止切换时使用另一份安装产物。 */
export function runtimeLockSha256(runtimeDir: string): string | null {
  try {
    if (!cloudHostRuntimePresent(runtimeDir)) return null;
    return createHash('sha256')
      .update(readFileSync(join(runtimeDir, 'package-lock.json')))
      .digest('hex');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/** 只有同一镜像、装配包和探测规则的结果可以复用。 */
function matchesTarget(row: PreparationRecord, target: PreparationTarget): boolean {
  return (
    row.imageId === target.imageId &&
    row.artifactSha256 === target.artifactSha256 &&
    row.probeRevision === target.probeRevision
  );
}

/** 忽略损坏或旧版格式记录，让后台按当前验收规则重新准备。 */
function isPreparationRecord(value: unknown): value is PreparationRecord {
  if (!value || typeof value !== 'object') return false;
  const row = value as Partial<PreparationRecord>;
  if (
    (row.imageId !== null && typeof row.imageId !== 'string') ||
    (row.artifactSha256 !== null && typeof row.artifactSha256 !== 'string') ||
    typeof row.probeRevision !== 'number'
  ) {
    return false;
  }
  if (row.status === 'ready') {
    return typeof row.lockSha256 === 'string' && /^[a-f0-9]{64}$/.test(row.lockSha256);
  }
  if (row.status === 'failed') {
    return [
      'runtime_image_missing',
      'runtime_install_failed',
      'install_version_mismatch',
      'probe_control_plane_unavailable',
      'probe_artifact_missing',
      'probe_artifact_changed',
      'probe_materialize_failed',
      'probe_web_failed',
    ].includes(String(row.error));
  }
  return false;
}

export class RuntimePreparationService implements RuntimePreparationPort {
  private imageId: string | null | undefined;
  private activeVersion: string | null = null;
  private reconciling = false;

  constructor(private readonly deps: RuntimePreparationDeps) {}

  private recordPath(version: string): string {
    if (!isSafeDesktopVersionSegment(version)) throw new Error('invalid_version');
    return join(this.deps.dataDir, 'runtime-preparations', version + '.json');
  }

  private readRecord(version: string): PreparationRecord | null {
    let value: unknown;
    try {
      value = JSON.parse(readFileSync(this.recordPath(version), 'utf8'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      if (error instanceof SyntaxError) return null;
      throw error;
    }
    return isPreparationRecord(value) ? value : null;
  }

  private saveRecord(version: string, row: PreparationRecord): void {
    mkdirSync(join(this.deps.dataDir, 'runtime-preparations'), { recursive: true });
    const path = this.recordPath(version);
    writeFileSync(path + '.tmp', JSON.stringify(row), 'utf8');
    renameSync(path + '.tmp', path);
  }

  private async inspectImage(): Promise<string | null> {
    const result = await this.deps.runDocker([
      'image',
      'inspect',
      '--format',
      '{{.Id}}',
      this.deps.dockerImage,
    ]);
    const imageId = result.stdout.trim();
    return result.code === 0 && /^sha256:[a-f0-9]{64}$/.test(imageId) ? imageId : null;
  }

  /** 返回已发布版本对当前镜像和装配包的准备状态。 */
  status(version: string, artifactSha256: string | null): RuntimePreparationStatus {
    if (this.activeVersion === version) return { status: 'preparing' };
    if (this.imageId === undefined) return { status: 'pending' };
    const row = this.readRecord(version);
    if (
      !row ||
      !matchesTarget(row, { imageId: this.imageId, artifactSha256, probeRevision: PROBE_REVISION })
    ) {
      return { status: 'pending' };
    }
    if (row.status === 'failed') return { status: 'failed', error: row.error };
    const runtimeDir = runtimeVersionHostDir(this.deps.runtimeRoot, version);
    return {
      status: runtimeDir && runtimeLockSha256(runtimeDir) === row.lockSha256 ? 'ready' : 'pending',
    };
  }

  /** 删除失败结果，使下一轮扫描可以重试。 */
  retry(version: string): void {
    if (this.readRecord(version)?.status === 'failed' && this.activeVersion !== version) {
      rmSync(this.recordPath(version), { force: true });
    }
  }

  /** 审批时重新核对镜像和验收记录，避免短周期内的镜像换指。 */
  async verified(version: string, artifactSha256: string | null): Promise<VerifiedRuntime | null> {
    this.imageId = await this.inspectImage();
    if (!this.imageId || this.status(version, artifactSha256).status !== 'ready') return null;
    const row = this.readRecord(version);
    return row?.status === 'ready' ? { imageId: this.imageId, lockSha256: row.lockSha256 } : null;
  }

  /** 每轮领取一个待验收版本，服务重启后从桌面发布记录继续。 */
  async reconcile(): Promise<void> {
    if (this.reconciling) return;
    this.reconciling = true;
    try {
      const { versions, artifactSha256 } = await this.deps.listReleases();
      const imageId = await this.inspectImage();
      this.imageId = imageId;
      const version = versions.find(
        (candidate) =>
          isSafeDesktopVersionSegment(candidate) &&
          this.status(candidate, artifactSha256).status === 'pending',
      );
      if (version)
        await this.prepare(version, { imageId, artifactSha256, probeRevision: PROBE_REVISION });
    } finally {
      this.reconciling = false;
    }
  }

  /** 安装并验收一个版本，失败时只保存稳定原因码。 */
  private async prepare(version: string, target: PreparationTarget): Promise<void> {
    const { imageId, artifactSha256 } = target;
    const runtimeDir = runtimeVersionHostDir(this.deps.runtimeRoot, version)!;
    let stage: RuntimePreparationError = 'runtime_install_failed';
    this.activeVersion = version;
    try {
      if (!imageId || !artifactSha256) {
        this.saveRecord(version, {
          ...target,
          status: 'failed',
          error: imageId ? 'probe_artifact_missing' : 'runtime_image_missing',
        });
        return;
      }
      await this.deps.install.ensureInstalled(version, imageId);
      const lockSha256 = runtimeLockSha256(runtimeDir);
      if (!lockSha256) throw new Error(stage);
      stage = 'probe_web_failed';
      await this.deps.probe(runtimeDir, imageId, artifactSha256);
      if (runtimeLockSha256(runtimeDir) !== lockSha256) throw new Error('install_version_mismatch');
      this.saveRecord(version, { ...target, status: 'ready', lockSha256 });
    } catch (error) {
      const code = (error as Error).message;
      const preparationErrors: RuntimePreparationError[] = [
        'runtime_image_missing',
        'runtime_install_failed',
        'install_version_mismatch',
        'probe_control_plane_unavailable',
        'probe_artifact_missing',
        'probe_artifact_changed',
        'probe_materialize_failed',
        'probe_web_failed',
      ];
      const reason = preparationErrors.includes(code as RuntimePreparationError)
        ? (code as RuntimePreparationError)
        : stage;
      this.saveRecord(version, { ...target, status: 'failed', error: reason });
    } finally {
      this.activeVersion = null;
    }
  }
}
