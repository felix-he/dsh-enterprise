/**
 * @file 手动上传历史版本
 * @desc 服务端只收 version 与 exe，SHA-512 由服务端实算，来源固定为手动上传。
 *   同步登记后异步封装，按钮只进入 loading，不画进度条（§10.1）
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
import { FileInput } from '@/components/ui/file-input';
import { Input } from '@/components/ui/input';
import { uploadDesktopPackage } from '@/contracts/desktop';
import { useZodForm } from '@/hooks/useZodForm';
import { fileField, versionField } from '@/lib/form-rules';
import type { ActionError } from '@/lib/action-error';

const schema = z.object({
  version: versionField,
  file: fileField
    .refine((file) => file.name.toLowerCase().endsWith('.exe'), '仅接受 .exe 文件')
    .refine((file) => file.size > 0, 'exe 文件为空'),
});

export function UploadDialog({
  open,
  onClose,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  if (!open) return null;
  return <UploadForm onClose={onClose} onDone={onDone} />;
}

function UploadForm({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const form = useZodForm(schema, { version: '', file: undefined as unknown as File });
  return (
    <FormDialog
      open
      onOpenChange={(next) => (next ? undefined : onClose())}
      title="手动上传安装包"
      description="用于官方源不可用或需要内部签名包的场景。上传后先进入待发布，不会自动切换当前下发版本。"
      form={form}
      submitLabel="上传并校验"
      successMessage="安装包已上传"
      onSubmit={async (values) => {
        await uploadDesktopPackage(values.version, values.file);
      }}
      onSuccess={onDone}
      mapFieldError={(error: ActionError) =>
        error.kind === 'conflict' ? { name: 'version', message: error.message } : null
      }
    >
      <FormField
        control={form.control}
        name="version"
        render={({ field }) => (
          <FormItem>
            <FormLabel>版本号</FormLabel>
            <FormControl>
              <Input {...field} className="font-mono" spellCheck={false} placeholder="3.9.0" />
            </FormControl>
            <FormDescription>
              格式 x.y.z，可带预发布标识（如 0.2.2-rc.5）。同一版本号不能重复登记。
            </FormDescription>
            <FormMessage />
          </FormItem>
        )}
      />
      <FormField
        control={form.control}
        name="file"
        render={({ field }) => (
          <FormItem>
            <FormLabel>安装包</FormLabel>
            <FormControl>
              <FileInput
                name={field.name}
                ref={field.ref}
                onBlur={field.onBlur}
                accept=".exe,application/vnd.microsoft.portable-executable"
                file={field.value instanceof File ? field.value : null}
                onFile={(next) => field.onChange(next)}
              />
            </FormControl>
            <FormDescription>仅接受 .exe。SHA-512 由服务端计算，不需要手填。</FormDescription>
            <FormMessage />
          </FormItem>
        )}
      />
    </FormDialog>
  );
}
