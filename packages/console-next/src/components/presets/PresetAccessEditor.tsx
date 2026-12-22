/**
 * @file 专家授权账号清单
 * @desc 单列 CheckList 呈现层：账号总数、已选人数与行映射（角色、作者、禁用态）。供 FormField 内使用，
 *   自身不含提交；保存只走外层 FormDialog（§8.5）。
 * @author TraeCode
 */
import { CheckList } from '@/components/common/CheckList';
import { Badge } from '@/components/ui/badge';
import { FormControl, FormLabel } from '@/components/ui/form';
import { type Account } from '@/contracts/accounts';

const ROLE_TEXT: Record<Account['role'], string> = { admin: '管理员', user: '普通账号' };

function accountTitle(account: Account): string {
  const name = account.displayName?.trim() ? account.displayName : account.username;
  return `${name} · ${account.username}`;
}

export function buildPresetAccessCheckListItems(
  accounts: Account[],
  authorId: string | null,
): Parameters<typeof CheckList>[0]['items'] {
  return accounts.map((account) => ({
    id: account.id,
    title: accountTitle(account),
    meta: account.disabled ? '已禁用 · 重新启用后授权仍然有效' : ROLE_TEXT[account.role],
    aside:
      account.id === authorId ? (
        <Badge variant="neutral">作者</Badge>
      ) : account.disabled ? (
        <Badge variant="danger">已禁用</Badge>
      ) : account.role === 'admin' ? (
        <Badge>管理员</Badge>
      ) : undefined,
    disabled: account.disabled,
  }));
}

export interface PresetAccessEditorProps {
  accounts: Account[];
  authorId: string | null;
  value: string[];
  onChange: (accountIds: string[]) => void;
}

/** 可静态测试的授权清单（不拉取远程数据） */
export function PresetAccessEditor({
  accounts,
  authorId,
  value,
  onChange,
}: PresetAccessEditorProps) {
  return (
    <>
      <div className="flex items-baseline justify-between gap-2">
        <FormLabel>{`账号（${accounts.length}）`}</FormLabel>
        <span className="text-xs text-muted-foreground">{`已选 ${value.length}`}</span>
      </div>
      <FormControl>
        <CheckList
          aria-label="授权账号"
          items={buildPresetAccessCheckListItems(accounts, authorId)}
          value={value}
          onChange={onChange}
        />
      </FormControl>
    </>
  );
}
