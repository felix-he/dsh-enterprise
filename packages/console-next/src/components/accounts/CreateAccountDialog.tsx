/**
 * @file 创建账号
 * @desc 原型 accounts.html「创建账号」。初始密码由管理员填写，接口不回显；成功提示请线下转交。
 *   用户名冲突等 409 留在对话框内
 * @author TraeCode
 */
import { z } from 'zod';

import { FormDialog } from '@/components/common/FormDialog';
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { createAccount } from '@/contracts/accounts';
import { useZodForm } from '@/hooks/useZodForm';
import { displayNameField, passwordField, roleField, usernameField } from '@/lib/form-rules';

const schema = z.object({
  username: usernameField,
  displayName: displayNameField,
  password: passwordField,
  role: roleField,
});

export function CreateAccountDialog({
  open,
  onClose,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const form = useZodForm(schema, {
    username: '',
    displayName: '',
    password: '',
    role: 'user',
  });

  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => (next ? undefined : onClose())}
      title="创建账号"
      description="创建后立即生效。初始密码只在此次填写，请线下转交。"
      form={form}
      submitLabel="创建账号"
      successMessage="账号已创建，请线下转交初始密码"
      onSubmit={async (values) => {
        await createAccount(values);
      }}
      onSuccess={onDone}
    >
      <div className="grid grid-cols-2 gap-3">
        <FormField
          control={form.control}
          name="username"
          render={({ field }) => (
            <FormItem>
              <FormLabel>用户名</FormLabel>
              <FormControl>
                <Input {...field} className="font-mono" autoComplete="off" spellCheck={false} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="displayName"
          render={({ field }) => (
            <FormItem>
              <FormLabel>显示名</FormLabel>
              <FormControl>
                <Input {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
      </div>
      <FormField
        control={form.control}
        name="role"
        render={({ field }) => (
          <FormItem>
            <FormLabel>角色</FormLabel>
            <Select value={field.value} onValueChange={field.onChange}>
              <FormControl>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
              </FormControl>
              <SelectContent>
                <SelectItem value="user">普通账号</SelectItem>
                <SelectItem value="admin">管理员</SelectItem>
              </SelectContent>
            </Select>
            <FormDescription>角色只有管理员与普通账号。提交资格不从角色推导。</FormDescription>
            <FormMessage />
          </FormItem>
        )}
      />
      <FormField
        control={form.control}
        name="password"
        render={({ field }) => (
          <FormItem>
            <FormLabel>初始密码</FormLabel>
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
    </FormDialog>
  );
}
