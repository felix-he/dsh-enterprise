/**
 * @file DeepSeek 官方密钥卡片
 * @desc 只写不回显；留空 PUT 保留库内密钥；清除走 DELETE。不下发接口、不展示明文。
 * @author felix-he
 */
import { useMemo, useState } from 'react';
import { Loader2Icon } from 'lucide-react';
import type { UseFormReturn } from 'react-hook-form';
import { toast } from 'sonner';

import { CopyableText } from '@/components/common/CopyableText';
import { SecretValueInput } from '@/components/common/SecretValueInput';
import {
  ActionErrorAlert,
  DangerConfirm,
  type DangerRequest,
} from '@/components/common/FormDialog';
import { StatePanel } from '@/components/common/StatePanel';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Skeleton } from '@/components/ui/skeleton';
import {
  clearDeepseekApiKey,
  getDeepseekApiKeyStatus,
  putDeepseekApiKey,
} from '@/contracts/model-profile';
import { useZodForm } from '@/hooks/useZodForm';
import { useRemoteData } from '@/hooks/useRemoteData';
import { toActionError, type ActionError } from '@/lib/action-error';
import {
  DEEPSEEK_REF_NAME,
  deepseekApiKeyFormSchema,
  type DeepseekApiKeyFormValues,
  toPutPayload,
} from '@/lib/deepseek-api-key-form';

const EMPTY_FORM: DeepseekApiKeyFormValues = { deepseekApiKey: '' };

export interface DeepSeekKeyEditorProps {
  saved: boolean;
  submitting: boolean;
  showPassword: boolean;
  form: UseFormReturn<{ deepseekApiKey: string }, unknown, DeepseekApiKeyFormValues>;
  saveError: ActionError | null;
  onTogglePassword: () => void;
  onSubmit: () => void;
  onRequestClear: () => void;
  onRefreshError?: () => void;
  busy?: boolean;
}

/** 可静态测试的表单区（不拉取远程数据） */
export function DeepSeekKeyEditor({
  saved,
  submitting,
  showPassword,
  form,
  saveError,
  onTogglePassword,
  onSubmit,
  onRequestClear,
  onRefreshError,
  busy,
}: DeepSeekKeyEditorProps) {
  return (
    <Form {...form}>
      <form
        className="flex flex-col gap-3.5"
        autoComplete="off"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        {saveError ? <ActionErrorAlert error={saveError} onRefresh={onRefreshError} /> : null}
        <FormField
          control={form.control}
          name="deepseekApiKey"
          render={({ field }) => (
            <FormItem>
              <div className="flex flex-wrap items-center gap-2">
                <FormLabel htmlFor="deepseek-api-key">API 密钥</FormLabel>
                {saved ? <Badge variant="ok">已保存</Badge> : null}
              </div>
              <FormControl>
                <SecretValueInput
                  {...field}
                  id="deepseek-api-key"
                  name="dsh-deepseek-api-key"
                  value={field.value ?? ''}
                  visible={showPassword}
                  onToggleVisible={onTogglePassword}
                  className="h-9 max-w-lg font-mono text-sm"
                  placeholder={saved ? '留空表示不修改已保存密钥' : '请输入 DeepSeek API 密钥'}
                  disabled={submitting || busy}
                  toggleDisabled={submitting || busy}
                  aria-busy={busy}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormDescriptionMeta saved={saved} />
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={!saved || submitting || busy}
            onClick={onRequestClear}
          >
            清除密钥
          </Button>
          <Button type="submit" disabled={submitting || busy}>
            {submitting ? <Loader2Icon className="animate-spin" /> : null}
            写入密钥
          </Button>
        </div>
      </form>
    </Form>
  );
}

function FormDescriptionMeta({ saved }: { saved: boolean }) {
  return (
    <p className="text-xs text-muted-foreground">
      本机凭据引用 <CopyableText value={DEEPSEEK_REF_NAME} mono />
      。不配置官方通道的模型列表与推理强度；DeepSeek 账号登录通道保持禁用。
      {saved ? ' 已保存时输入框不会回显明文。' : null}
    </p>
  );
}

export function DeepSeekKeyCard() {
  const remote = useRemoteData((signal) => getDeepseekApiKeyStatus(signal), []);
  const form = useZodForm(deepseekApiKeyFormSchema, EMPTY_FORM);
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [saveError, setSaveError] = useState<ActionError | null>(null);
  const [clearing, setClearing] = useState(false);

  const saved = remote.data?.saved === true;
  const busy = remote.status === 'loading' || remote.refreshing;

  const clearRequest = useMemo<DangerRequest | null>(() => {
    if (!clearing) return null;
    return {
      title: '清除官方 DeepSeek 密钥',
      confirmLabel: '清除密钥',
      tone: 'destructive',
      successMessage: '官方密钥已清除',
      impacts: [
        '服务端删除企业统一密钥，本页将显示未保存。',
        `员工下次登录同步时将删除本机 ${DEEPSEEK_REF_NAME} 引用。`,
        '不删除 ENTERPRISE_KB、ENTERPRISE_SUBMIT 等企业凭据引用。',
      ],
      run: async () => {
        await clearDeepseekApiKey();
      },
    };
  }, [clearing]);

  const save = form.handleSubmit(async (values) => {
    setSubmitting(true);
    setSaveError(null);
    try {
      await putDeepseekApiKey(toPutPayload(values));
    } catch (error) {
      setSubmitting(false);
      const actionError = toActionError(error);
      if (actionError.kind === 'unauthorized') {
        toast.error(actionError.message);
        return;
      }
      setSaveError(actionError);
      return;
    }
    setSubmitting(false);
    form.reset(EMPTY_FORM);
    setShowPassword(false);
    toast.success('官方密钥已写入');
    remote.reload();
  });

  const header = (
    <CardHeader>
      <CardTitle>DeepSeek 官方密钥</CardTitle>
      <CardDescription>
        企业统一密钥，员工登录后写入桌面凭据。引用名{' '}
        <span className="font-mono text-foreground/80">{DEEPSEEK_REF_NAME}</span>。
      </CardDescription>
    </CardHeader>
  );

  if (remote.status === 'loading' && remote.data === undefined) {
    return (
      <Card>
        {header}
        <CardContent className="flex flex-col gap-3" aria-busy="true">
          <Skeleton className="h-10" />
          <Skeleton className="h-10" />
          <Skeleton className="h-10" />
        </CardContent>
      </Card>
    );
  }

  if (remote.status === 'error') {
    return (
      <Card>
        {header}
        <CardContent>
          <StatePanel
            tone="danger"
            title="加载失败"
            desc="请重试；持续出现请提供请求时间。"
            actions={
              <Button variant="outline" size="sm" onClick={() => remote.reload()}>
                重试
              </Button>
            }
          />
        </CardContent>
      </Card>
    );
  }

  return (
    <Card aria-busy={busy || undefined}>
      {header}
      <CardContent>
        <DeepSeekKeyEditor
          saved={saved}
          submitting={submitting}
          showPassword={showPassword}
          form={form}
          saveError={saveError}
          busy={busy}
          onTogglePassword={() => setShowPassword((shown) => !shown)}
          onSubmit={() => void save()}
          onRequestClear={() => setClearing(true)}
          onRefreshError={remote.reload}
        />
      </CardContent>
      <DangerConfirm
        request={clearRequest}
        onClose={() => setClearing(false)}
        onDone={() => {
          form.reset(EMPTY_FORM);
          setShowPassword(false);
          remote.reload();
        }}
      />
    </Card>
  );
}
