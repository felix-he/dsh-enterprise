/**
 * @file 禁用或启用账号
 * @desc 禁用会撤销该账号全部会话，立即无法登录；不吊销知识库凭据。启用不恢复已撤销的会话
 * @author TraeCode
 */
import { useMemo } from 'react';

import { DangerConfirm, type DangerRequest } from '@/components/common/FormDialog';
import { disableAccount, enableAccount, type Account } from '@/contracts/accounts';

export type AccountStatusAction = { kind: 'disable' | 'enable'; account: Account };

export function AccountStatusDialog({
  action,
  onClose,
  onDone,
}: {
  action: AccountStatusAction | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const request = useMemo<DangerRequest | null>(() => {
    if (!action) return null;
    const name = action.account.username;
    if (action.kind === 'disable') {
      return {
        title: `禁用账号 ${name}`,
        confirmLabel: '禁用',
        tone: 'destructive',
        successMessage: `已禁用账号 ${name}`,
        impacts: ['该账号立即无法登录。', '已有会话全部撤销。', '知识库访问凭据不会因此作废。'],
        run: async () => {
          await disableAccount(action.account.id);
        },
      };
    }
    return {
      title: `启用账号 ${name}`,
      confirmLabel: '启用',
      successMessage: `已启用账号 ${name}`,
      impacts: [
        '该账号可以重新登录。',
        '已撤销的会话不会恢复。',
        '此前吊销的知识库凭据不会自动恢复。',
      ],
      run: async () => {
        await enableAccount(action.account.id);
      },
    };
  }, [action]);

  return <DangerConfirm request={request} onClose={onClose} onDone={onDone} />;
}
