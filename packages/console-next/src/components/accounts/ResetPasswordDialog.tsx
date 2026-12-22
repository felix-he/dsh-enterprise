/**
 * @file 重置密码表单
 * @desc 原型 accounts.html「dlg-reset」：警示条 + 新密码 + 重置原因。提示文案以服务端事实为准：
 *   重置即撤销该账号全部会话（不是保留一段时间），知识库凭据不受影响；密码只校验 8–128 位（§8.2，强度不在前端复刻）。
 *   接口不接收原因（auditReason=false），原因字段禁用并在标签旁标「接口待补齐」，不参与提交。
 *   提交、校验、服务端错误与成功四态均由 FormDialog 承担
 * @author TraeCode
 */
import { useId } from 'react';
import { TriangleAlertIcon } from 'lucide-react';
import { z } from 'zod';

import { CapabilityGap } from '@/components/common/CapabilityGap';
import { FormDialog } from '@/components/common/FormDialog';
import { Alert, AlertBody, AlertDescription, AlertTitle } from '@/components/ui/alert';
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { CAPABILITIES } from '@/config/capabilities';
import { resetAccountPassword, type Account } from '@/contracts/accounts';
import { useRetainedValue } from '@/hooks/useRetainedValue';
import { useZodForm } from '@/hooks/useZodForm';
import { passwordField } from '@/lib/form-rules';

const schema = z.object({ password: passwordField });

export interface ResetPasswordDialogProps {
  /** 非空即打开 */
  account: Pick<Account, 'id' | 'username' | 'displayName'> | null;
  onClose: () => void;
  onDone: () => void;
}

export function ResetPasswordDialog({ account, onClose, onDone }: ResetPasswordDialogProps) {
  const form = useZodForm(schema, { password: '' });
  const shown = useRetainedValue(account);
  const reasonId = useId();

  return (
    <FormDialog
      open={account !== null}
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={`重置密码 · ${shown?.displayName || shown?.username || ''}`}
      description="重置后旧密码立即失效，新密码只显示一次。"
      form={form}
      onSubmit={async ({ password }) => {
        if (!account) return;
        await resetAccountPassword(account.id, password);
      }}
      submitLabel="重置密码"
      successMessage="密码已重置，请线下转交"
      onSuccess={onDone}
    >
      <Alert variant="warn">
        <TriangleAlertIcon />
        <AlertBody>
          <AlertTitle>旧密码会立即失效</AlertTitle>
          <AlertDescription>该账号已登录的会话全部退出；知识库凭据不受影响。</AlertDescription>
        </AlertBody>
      </Alert>
      <FormField
        control={form.control}
        name="password"
        render={({ field }) => (
          <FormItem>
            <FormLabel>新密码</FormLabel>
            <FormControl>
              <Input
                {...field}
                type="text"
                autoComplete="new-password"
                spellCheck={false}
                className="font-mono"
              />
            </FormControl>
            <FormDescription>8–128 位。</FormDescription>
            <FormMessage />
          </FormItem>
        )}
      />
      {CAPABILITIES.auditReason ? null : (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-1">
            <Label htmlFor={reasonId}>重置原因</Label>
            <CapabilityGap reason="重置密码接口不接收原因，原因无法写入操作记录。" />
          </div>
          <Textarea id={reasonId} disabled placeholder="例如：员工反馈无法登录" />
        </div>
      )}
    </FormDialog>
  );
}
