/**
 * @file 已保存提供商编辑对话框
 * @desc 新增/编辑单条 model-providers；catalog 从目录引入，custom 手填 id。
 * @author felix-he
 */
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';

import { FormDialog } from '@/components/common/FormDialog';
import { SecretValueInput } from '@/components/common/SecretValueInput';
import { Badge } from '@/components/ui/badge';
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
  createModelProvider,
  updateModelProvider,
  type AdminSavedProvider,
} from '@/contracts/model-providers';
import { listProviderCatalog, type CatalogProviderRow } from '@/contracts/provider-catalog';
import { useZodForm } from '@/hooks/useZodForm';
import {
  emptyProviderFormValues,
  formValuesFromProvider,
  mapProviderFieldError,
  modelProviderFormSchema,
  toUpsertPayload,
} from '@/lib/model-provider-form';
import { PROVIDER_PROTOCOLS } from '@/lib/provider-catalog-form';

import { ModelProviderModelsSection } from './ModelProviderModelsSection';

export function ModelProviderDialog({
  provider,
  onClose,
  onDone,
}: {
  /** null 为新增 */
  provider: AdminSavedProvider | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const creating = provider === null;
  const [showPassword, setShowPassword] = useState(false);
  const [catalogRows, setCatalogRows] = useState<CatalogProviderRow[]>([]);
  const [catalogLoadError, setCatalogLoadError] = useState(false);
  const [selectedCatalogId, setSelectedCatalogId] = useState<string>('');
  const [selectedEndpointKey, setSelectedEndpointKey] = useState<string>('');

  const initialValues = useMemo(
    () => (provider ? formValuesFromProvider(provider) : emptyProviderFormValues('catalog')),
    [provider],
  );

  const form = useZodForm(modelProviderFormSchema, initialValues);
  const kind = form.watch('kind');
  const apiKeySaved = provider?.apiKeySaved === true;

  useEffect(() => {
    if (!creating) return;
    let cancelled = false;
    void listProviderCatalog()
      .then((res) => {
        if (!cancelled) setCatalogRows(res.providers);
      })
      .catch(() => {
        if (!cancelled) setCatalogLoadError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [creating]);

  const selectedCatalog = catalogRows.find((row) => row.id === selectedCatalogId);

  useEffect(() => {
    if (!creating || kind !== 'catalog' || !selectedCatalog) return;
    form.setValue('providerId', selectedCatalog.providerId, { shouldDirty: true });
    form.setValue('displayName', selectedCatalog.displayName, { shouldDirty: true });
    const endpoints = selectedCatalog.endpoints;
    if (endpoints.length === 0) return;
    const key =
      selectedEndpointKey && endpoints.some((e) => endpointKey(e) === selectedEndpointKey)
        ? selectedEndpointKey
        : endpointKey(endpoints[0]!);
    if (!selectedEndpointKey) setSelectedEndpointKey(key);
    const ep = endpoints.find((e) => endpointKey(e) === key) ?? endpoints[0]!;
    form.setValue('protocol', ep.protocol, { shouldDirty: true });
    form.setValue('baseUrl', ep.baseUrl, { shouldDirty: true });
  }, [creating, kind, selectedCatalog, selectedEndpointKey, form]);

  const clearApiKey = async () => {
    if (!provider) return;
    const snapshot = formValuesFromProvider(provider);
    await updateModelProvider(
      provider.providerId,
      toUpsertPayload(snapshot, { clearApiKey: true }),
    );
    form.setValue('apiKey', '');
    toast.success('密钥已清除');
    onDone();
  };

  return (
    <FormDialog
      open
      dialogSize="wide"
      onOpenChange={(next) => (next ? undefined : onClose())}
      title={creating ? '添加提供商' : '编辑提供商'}
      description={
        creating
          ? '目录内提供商从目录引入快照；自定义提供商 id 创建后不可修改。'
          : '密钥只写不回显；留空表示保留库内密钥。'
      }
      form={form}
      submitLabel={creating ? '添加提供商' : '保存'}
      successMessage={creating ? '提供商已添加' : '提供商已保存'}
      mapFieldError={(error) => mapProviderFieldError(error)}
      onSubmit={async (values) => {
        const body = toUpsertPayload(values);
        if (creating) await createModelProvider(body);
        else await updateModelProvider(provider.providerId, body);
      }}
      onSuccess={onDone}
    >
      {creating ? (
        <>
          <div className="grid grid-cols-2 gap-3">
            <FormField
              control={form.control}
              name="kind"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>类型</FormLabel>
                  <Select
                    value={field.value}
                    onValueChange={(value: 'catalog' | 'custom') => {
                      field.onChange(value);
                      if (value === 'custom') {
                        setSelectedCatalogId('');
                        setSelectedEndpointKey('');
                      }
                    }}
                  >
                    <FormControl>
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value="catalog">目录内</SelectItem>
                      <SelectItem value="custom">自定义</SelectItem>
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />
            {kind === 'catalog' ? (
              <FormItem>
                <FormLabel>从提供商目录引入</FormLabel>
                <Select
                  value={selectedCatalogId || undefined}
                  onValueChange={(id) => {
                    setSelectedCatalogId(id);
                    setSelectedEndpointKey('');
                  }}
                >
                  <FormControl>
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder={catalogLoadError ? '目录加载失败' : '选择目录项'} />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    {catalogRows.map((row) => (
                      <SelectItem key={row.id} value={row.id}>
                        {row.displayName}（{row.providerId}）
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormItem>
            ) : (
              <FormItem>
                <FormLabel className="text-muted-foreground">从提供商目录引入</FormLabel>
                <p className="flex h-8 items-center text-xs text-muted-foreground">
                  自定义类型在下方手填提供商 id
                </p>
              </FormItem>
            )}
          </div>
          {kind === 'catalog' && selectedCatalog && selectedCatalog.endpoints.length > 1 ? (
            <FormItem>
              <FormLabel>协议与地址</FormLabel>
              <Select
                value={selectedEndpointKey || undefined}
                onValueChange={setSelectedEndpointKey}
              >
                <FormControl>
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="选择协议与地址" />
                  </SelectTrigger>
                </FormControl>
                <SelectContent>
                  {selectedCatalog.endpoints.map((ep) => {
                    const key = endpointKey(ep);
                    return (
                      <SelectItem key={key} value={key}>
                        {protocolLabel(ep.protocol)} — {ep.baseUrl}
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            </FormItem>
          ) : null}
        </>
      ) : (
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <span className="text-muted-foreground">类型</span>
            <p className="font-medium">{provider.kind === 'catalog' ? '目录内' : '自定义'}</p>
          </div>
          <div>
            <span className="text-muted-foreground">提供商 id</span>
            <p className="font-mono text-xs">{provider.providerId}</p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        <FormField
          control={form.control}
          name="providerId"
          render={({ field }) => (
            <FormItem>
              <FormLabel>提供商 id</FormLabel>
              <FormControl>
                <Input
                  {...field}
                  name="dsh-model-provider-id"
                  className="font-mono text-sm"
                  readOnly={!creating || kind === 'catalog'}
                  disabled={!creating ? true : kind === 'catalog'}
                  autoComplete="off"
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
              <FormLabel>显示名</FormLabel>
              <FormControl>
                <Input {...field} autoComplete="off" />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
      </div>

      <FormField
        control={form.control}
        name="protocol"
        render={({ field }) => (
          <FormItem>
            <FormLabel>API 协议</FormLabel>
            <Select value={field.value} onValueChange={field.onChange}>
              <FormControl>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
              </FormControl>
              <SelectContent>
                {PROVIDER_PROTOCOLS.map((p) => (
                  <SelectItem key={p.value} value={p.value}>
                    {p.label}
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
        name="baseUrl"
        render={({ field }) => (
          <FormItem>
            <FormLabel>API 地址</FormLabel>
            <FormControl>
              <Input
                {...field}
                className="font-mono text-sm"
                autoComplete="off"
                spellCheck={false}
              />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />

      <FormField
        control={form.control}
        name="apiKey"
        render={({ field }) => (
          <FormItem>
            <div className="flex flex-wrap items-center gap-2">
              <FormLabel>API 密钥</FormLabel>
              {apiKeySaved ? <Badge variant="ok">已保存</Badge> : null}
            </div>
            <FormControl>
              <SecretValueInput
                {...field}
                name="dsh-model-provider-api-key"
                value={field.value ?? ''}
                visible={showPassword}
                onToggleVisible={() => setShowPassword((v) => !v)}
                className="font-mono text-sm"
                placeholder={
                  creating
                    ? '请输入 API 密钥'
                    : apiKeySaved
                      ? '留空使用已保存凭据'
                      : '请输入 API 密钥'
                }
              />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />

      {!creating && apiKeySaved ? (
        <Button type="button" variant="outline" size="sm" onClick={() => void clearApiKey()}>
          清除密钥
        </Button>
      ) : null}

      <ModelProviderModelsSection
        form={form}
        creating={creating}
        providerId={provider?.providerId}
        apiKeySaved={apiKeySaved}
      />
    </FormDialog>
  );
}

function endpointKey(ep: { protocol: string; baseUrl: string }): string {
  return `${ep.protocol}\n${ep.baseUrl}`;
}

const PROTOCOL_LABELS = new Map(PROVIDER_PROTOCOLS.map((p) => [p.value, p.label]));

function protocolLabel(value: string): string {
  return PROTOCOL_LABELS.get(value as (typeof PROVIDER_PROTOCOLS)[number]['value']) ?? value;
}
