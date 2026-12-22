/**
 * @file 知识库治理写审计
 * @desc 按篇写、快照恢复等治理动作落库；不复制正文，与只读访问审计分域。
 * @author felix-he
 */
import { uuidv7 } from '@dsh-enterprise/shared';
import { db } from '../db/index.js';
import { kbGovernanceEvents } from '../db/schema.js';

export type KbGovernanceAction =
  | 'doc_create'
  | 'doc_overwrite'
  | 'doc_delete'
  | 'doc_restore'
  | 'asset_put'
  | 'asset_delete'
  | 'submission'
  | 'submission_approve'
  | 'submission_reject';

export interface GovernanceAuditInput {
  accountId: string;
  vaultId: string;
  action: KbGovernanceAction;
  targetPath?: string;
  targetSha256?: string | null;
  targetBytes?: number | null;
}

export async function recordGovernanceEvent(input: GovernanceAuditInput): Promise<void> {
  await db.insert(kbGovernanceEvents).values({
    id: uuidv7(),
    accountId: input.accountId,
    vaultId: input.vaultId,
    action: input.action,
    targetPath: input.targetPath ?? null,
    targetSha256: input.targetSha256 ?? null,
    targetBytes: input.targetBytes ?? null,
  });
}
