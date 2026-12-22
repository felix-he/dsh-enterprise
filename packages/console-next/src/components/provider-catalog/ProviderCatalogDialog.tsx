/**
 * @file 提供商目录编辑对话框
 * @desc 维护一条提供商：id、显示名、多组协议与地址。不含密钥和模型。
 * @author felix-he
 */
import { PlusIcon, Trash2Icon } from 'lucide-react';
import { useFieldArray } from 'react-hook-form';

import { FormDialog } from '@/components/common/FormDialog';
import { Button } from '@/components/ui/button';
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  createProviderCatalog,
  updateProviderCatalog,
  type CatalogProviderRow,
} from '@/contracts/provider-catalog';
import { useZodForm } from '@/hooks/useZodForm';
import {
  CATALOG_FORM_ERRORS,
  PROVIDER_PROTOCOLS,
  providerCatalogFormSchema,
} from '@/lib/provider-catalog-form';

export function ProviderCatalogDialog({
  provider,
  onClose,
  onDone,
}: {
  /** null 为新增 */
  provider: CatalogProviderRow | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const form = useZodForm(providerCatalogFormSchema, {
    providerId: provider?.providerId ?? '',
    displayName: provider?.displayName ?? '',
    endpoints: provider?.endpoints.length
      ? provider.endpoints
      : [{ protocol: PROVIDER_PROTOCOLS[0].value, baseUrl: '' }],
  });
  const endpoints = useFieldArray({ control: form.control, name: 'endpoints' });
  const creating = provider === null;

  return (
    <FormDialog
      open
      onOpenChange={(next) => (next ? undefined : onClose())}
      title={creating ? '添加提供商' : '编辑提供商'}
      description="密钥和模型在模型管理里配置，保存后与目录无关。"
      form={form}
      submitLabel={creating ? '添加提供商' : '保存'}
      successMessage={creating ? '提供商已添加' : '提供商已保存'}
      mapFieldError={(error) =>
        error.message === CATALOG_FORM_ERRORS.providerIdTaken
          ? { name: 'providerId', message: error.message }
          : null
      }
      onSubmit={async (values) => {
        if (creating) await createProviderCatalog(values);
        else await updateProviderCatalog(provider.id, values);
      }}
      onSuccess={onDone}
    >
      <div className="grid grid-cols-2 gap-3">
        <FormField
          control={form.control}
          name="providerId"
          render={({ field }) => (
            <FormItem>
              <FormLabel>提供商 id</FormLabel>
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
      <div className="flex flex-col gap-3">
        <p className="text-xs font-medium">协议与地址</p>
        {endpoints.fields.map((endpoint, index) => (
          <div key={endpoint.id} className="flex flex-col gap-3.5 rounded-md border p-3">
            <FormField
              control={form.control}
              name={`endpoints.${index}.protocol`}
              render={({ field }) => (
                <FormItem>
                  <div className="flex items-center justify-between gap-2">
                    <FormLabel>API 协议</FormLabel>
                    {endpoints.fields.length > 1 ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="iconXs"
                        aria-label="移除这组协议与地址"
                        onClick={() => endpoints.remove(index)}
                      >
                        <Trash2Icon />
                      </Button>
                    ) : null}
                  </div>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <FormControl>
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {PROVIDER_PROTOCOLS.map((protocol) => (
                        <SelectItem key={protocol.value} value={protocol.value}>
                          {protocol.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name={`endpoints.${index}.baseUrl`}
              render={({ field }) => (
                <FormItem>
                  <FormLabel>API 地址</FormLabel>
                  <FormControl>
                    <Input {...field} spellCheck={false} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>
        ))}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-fit"
          onClick={() => endpoints.append({ protocol: PROVIDER_PROTOCOLS[0].value, baseUrl: '' })}
        >
          <PlusIcon />
          添加协议与地址
        </Button>
      </div>
    </FormDialog>
  );
}
