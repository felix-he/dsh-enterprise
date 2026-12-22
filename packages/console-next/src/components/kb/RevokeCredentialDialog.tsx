/**
 * @file 吊销知识库凭据
 * @desc 只作废这一枚凭据，不改授权名单。成功后由调用方 refetch
 * @author TraeCode
 */
import { useMemo } from 'react';

import { DangerConfirm, type DangerRequest } from '@/components/common/FormDialog';
import { revokeKbCredential, type KbCredential } from '@/contracts/kb';

export function RevokeCredentialDialog({
  credential,
  onClose,
  onDone,
}: {
  credential: KbCredential | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const request = useMemo<DangerRequest | null>(() => {
    if (!credential) return null;
    const who = credential.username ?? credential.accountId;
    return {
      title: `吊销凭据 ${credential.id}`,
      confirmLabel: '吊销',
      tone: 'destructive',
      successMessage: `已吊销凭据 ${credential.id}`,
      impacts: [
        `${who} 使用这枚凭据的客户端会在下一次请求被拒绝。`,
        '知识库内容和授权名单不变。',
        '管理端不能代铸新凭据，需要由该账号本人重新铸造。',
      ],
      run: async () => {
        await revokeKbCredential(credential.id);
      },
    };
  }, [credential]);

  return <DangerConfirm request={request} onClose={onClose} onDone={onDone} />;
}
