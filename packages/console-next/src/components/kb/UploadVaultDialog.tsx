/**
 * @file 知识库装载
 * @desc 新建知识库：zip 安全解包后初次整包装载并注册索引。已有库标识不可再次整包上传。
 *   同步完成，按钮只进入 loading，不画进度条（§10.1）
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
import { uploadKbVault, type KbVault } from '@/contracts/kb';
import { useZodForm } from '@/hooks/useZodForm';
import { displayNameField, fileField } from '@/lib/form-rules';

const schema = z.object({
  vaultId: z
    .string()
    .regex(
      /^[a-z0-9][a-z0-9_-]{0,63}$/,
      '知识库标识需以小写字母或数字开头，仅含小写字母、数字、下划线或连字符，最长 64 位',
    ),
  displayName: displayNameField,
  file: fileField,
});

export function UploadVaultDialog({
  open,
  initial,
  onClose,
  onDone,
}: {
  open: boolean;
  /** 未装载库预填标识与名称；已装载库不可经此上传 */
  initial: Pick<KbVault, 'vaultId' | 'displayName'> | null;
  onClose: () => void;
  onDone: () => void;
}) {
  if (!open) return null;
  return (
    <UploadForm
      key={`${initial?.vaultId ?? 'new'}:${initial?.displayName ?? ''}`}
      initial={initial}
      onClose={onClose}
      onDone={onDone}
    />
  );
}

function UploadForm({
  initial,
  onClose,
  onDone,
}: {
  initial: Pick<KbVault, 'vaultId' | 'displayName'> | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const form = useZodForm(schema, {
    vaultId: initial?.vaultId ?? '',
    displayName: initial?.displayName ?? '',
    file: undefined as unknown as File,
  });

  return (
    <FormDialog
      open
      onOpenChange={(next) => (next ? undefined : onClose())}
      title={initial ? `装载 · ${initial.displayName}` : '装载知识库'}
      description="上传 zip 后立即过滤、复制并建立索引。仅用于尚不存在的知识库标识；已有库请通过知识库维护按篇更新。"
      form={form}
      submitLabel="装载"
      successMessage="知识库已装载"
      onSubmit={async (values) => {
        await uploadKbVault(values.vaultId, values.displayName, values.file);
      }}
      onSuccess={onDone}
    >
      <FormField
        control={form.control}
        name="vaultId"
        render={({ field }) => (
          <FormItem>
            <FormLabel>知识库标识</FormLabel>
            <FormControl>
              <Input
                {...field}
                className="font-mono"
                spellCheck={false}
                placeholder="procurement-kb"
              />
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
            <FormLabel>名称</FormLabel>
            <FormControl>
              <Input {...field} placeholder="采购知识库" />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
      <FormField
        control={form.control}
        name="file"
        render={({ field }) => (
          <FormItem>
            <FormLabel>压缩包</FormLabel>
            <FormControl>
              <FileInput
                name={field.name}
                ref={field.ref}
                onBlur={field.onBlur}
                accept=".zip,application/zip"
                file={field.value instanceof File ? field.value : null}
                onFile={(next) => field.onChange(next)}
              />
            </FormControl>
            <FormDescription>
              zip 内需要有 Markdown 文档。装载完成前按钮保持加载，没有进度百分比。
            </FormDescription>
            <FormMessage />
          </FormItem>
        )}
      />
    </FormDialog>
  );
}
