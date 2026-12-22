/**
 * @file 拉起前云运行时门闩
 * @desc 核对批准记录、已验收的依赖锁与实际 CLI 版本。
 * @author felix-he
 */
import type { ApprovedRuntimeRecord } from './approved-runtime-store.js';
import { runtimeLockSha256 } from './preparation.js';
import type { DshVersionRunner } from './dsh-version.js';
import { cloudHostRuntimePresent } from '../config.js';

export type RuntimeGateFailure = 'no_approval' | 'cli_missing' | 'version_mismatch';

export interface RuntimeGateInput {
  runtimeDir: string;
  approved: ApprovedRuntimeRecord | null;
  runDshVersion: DshVersionRunner;
}

export type RuntimeGateOk = {
  ok: true;
  approved: ApprovedRuntimeRecord;
};

export type RuntimeGateResult = RuntimeGateOk | { ok: false; reason: RuntimeGateFailure };

/**
 * 拉起前核对云运行时；任一项不满足则不得调用容器引擎 run。
 */
export async function checkRuntimeBeforeStart(input: RuntimeGateInput): Promise<RuntimeGateResult> {
  const { approved } = input;
  if (!approved) return { ok: false, reason: 'no_approval' };
  if (!cloudHostRuntimePresent(input.runtimeDir)) {
    return { ok: false, reason: 'cli_missing' };
  }
  if (approved.verified && runtimeLockSha256(input.runtimeDir) !== approved.verified.lockSha256) {
    return { ok: false, reason: 'version_mismatch' };
  }
  const reported = await input.runDshVersion(input.runtimeDir, approved.verified?.imageId);
  const normalized = reported?.trim() ?? '';
  if (normalized.length === 0 || normalized !== approved.desktopVersion) {
    return { ok: false, reason: 'version_mismatch' };
  }
  return { ok: true, approved };
}
