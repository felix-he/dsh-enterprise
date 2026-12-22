/**
 * @file 模型页默认模型
 * @desc 三个字段一起选择并保存；已保存值可经确认清除。选项只来自已保存提供商；非法组合不能提交。
 */
import { useMemo, useState } from 'react';
import { Loader2Icon } from 'lucide-react';
import { toast } from 'sonner';

import {
  ActionErrorAlert,
  DangerConfirm,
  type DangerRequest,
} from '@/components/common/FormDialog';
import { StatePanel } from '@/components/common/StatePanel';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import type { AdminSavedProvider } from '@/contracts/model-providers';
import {
  deleteDefaultModel,
  getDefaultModel,
  putDefaultModel,
  type DefaultModelSelection,
} from '@/contracts/model-profile';
import { listModelProviders } from '@/contracts/model-providers';
import { useRemoteData } from '@/hooks/useRemoteData';
import { toActionError, type ActionError } from '@/lib/action-error';
import {
  defaultModelCanSubmit,
  initialDefaultModel,
  modelsFor,
  reasoningLevelsFor,
} from '@/lib/default-model-form';

export interface DefaultModelEditorProps {
  providers: AdminSavedProvider[];
  saved: DefaultModelSelection | null;
  value: DefaultModelSelection;
  submitting: boolean;
  clearing: boolean;
  saveError: ActionError | null;
  onChange: (value: DefaultModelSelection) => void;
  onSubmit: () => void;
  onClear: () => void;
  onRefreshError?: () => void;
}

function savedText(saved: DefaultModelSelection | null): string {
  if (!saved) return '尚未保存';
  return `${saved.provider} / ${saved.model} / ${saved.reasoningEffort}`;
}

/** 可静态测试的表单区（不拉取远程数据） */
export function DefaultModelEditor({
  providers,
  saved,
  value,
  submitting,
  clearing,
  saveError,
  onChange,
  onSubmit,
  onClear,
  onRefreshError,
}: DefaultModelEditorProps) {
  const models = modelsFor(providers, value.provider);
  const levels = reasoningLevelsFor(providers, value.provider, value.model);
  const canSubmit = defaultModelCanSubmit(providers, value) && !submitting && !clearing;

  return (
    <form
      className="flex flex-col gap-3.5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!defaultModelCanSubmit(providers, value)) return;
        onSubmit();
      }}
    >
      {saveError ? <ActionErrorAlert error={saveError} onRefresh={onRefreshError} /> : null}
      <p className="text-sm text-muted-foreground">
        当前已保存：<span className="text-foreground">{savedText(saved)}</span>
      </p>
      <div className="grid gap-3.5 sm:grid-cols-3">
        <div className="flex flex-col gap-2">
          <Label htmlFor="default-model-provider">提供商</Label>
          <Select
            value={value.provider || undefined}
            onValueChange={(provider) => onChange({ provider, model: '', reasoningEffort: '' })}
          >
            <SelectTrigger id="default-model-provider" className="w-full">
              <SelectValue placeholder="选择提供商" />
            </SelectTrigger>
            <SelectContent>
              {providers.map((row) => (
                <SelectItem key={row.providerId} value={row.providerId}>
                  {row.displayName}（{row.providerId}）
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="default-model-id">模型</Label>
          <Select
            value={value.model || undefined}
            onValueChange={(model) => onChange({ ...value, model, reasoningEffort: '' })}
            disabled={!value.provider}
          >
            <SelectTrigger id="default-model-id" className="w-full">
              <SelectValue placeholder="选择模型" />
            </SelectTrigger>
            <SelectContent>
              {models.map((row) => (
                <SelectItem key={row.id} value={row.id}>
                  {row.displayName ?? row.id}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="default-model-effort">推理档位</Label>
          <Select
            value={value.reasoningEffort || undefined}
            onValueChange={(reasoningEffort) => onChange({ ...value, reasoningEffort })}
            disabled={levels.length === 0}
          >
            <SelectTrigger id="default-model-effort" className="w-full">
              <SelectValue placeholder={levels.length === 0 ? '该模型未声明档位' : '选择档位'} />
            </SelectTrigger>
            <SelectContent>
              {levels.map((level) => (
                <SelectItem key={level} value={level}>
                  {level}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={!saved || submitting || clearing}
          onClick={onClear}
        >
          清除默认模型
        </Button>
        <Button type="submit" disabled={!canSubmit}>
          {submitting ? <Loader2Icon className="animate-spin" /> : null}
          保存默认模型
        </Button>
      </div>
    </form>
  );
}

export function DefaultModelCard() {
  const remote = useRemoteData(async (signal) => {
    const [providers, current] = await Promise.all([
      listModelProviders(signal),
      getDefaultModel(signal),
    ]);
    return { providers: providers.providers, defaultModel: current.defaultModel };
  }, []);
  const [draft, setDraft] = useState<DefaultModelSelection | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [saveError, setSaveError] = useState<ActionError | null>(null);

  const clearRequest = useMemo<DangerRequest | null>(() => {
    if (!clearing) return null;
    return {
      title: '清除默认模型',
      confirmLabel: '清除默认模型',
      tone: 'destructive',
      successMessage: '默认模型已清除',
      impacts: [
        '服务端删除已保存的默认模型，本页将显示尚未保存。',
        '员工下次同步不再下发这条默认模型，并删除本机由企业写入的 agent-default-model。',
        '企业从未保存过默认模型时，同步不改动本机已有的 agent-default-model。',
      ],
      run: () => deleteDefaultModel().then(() => undefined),
    };
  }, [clearing]);

  const providers = remote.data?.providers ?? [];
  const saved = remote.data?.defaultModel ?? null;
  const value = draft ?? initialDefaultModel(providers, saved);

  const header = (
    <CardHeader>
      <CardTitle>默认模型</CardTitle>
      <CardDescription>
        三个字段一起保存。员工下次同步写入本机 agent-default-model，并覆盖桌面上改过的同名配置。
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
        </CardContent>
      </Card>
    );
  }

  if (remote.status === 'error' || remote.status === 'forbidden') {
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
    <Card aria-busy={submitting || clearing || undefined}>
      {header}
      <CardContent>
        <DefaultModelEditor
          providers={providers}
          saved={saved}
          value={value}
          submitting={submitting}
          clearing={clearing}
          saveError={saveError}
          onRefreshError={remote.reload}
          onChange={(next) => {
            setSaveError(null);
            setDraft(next);
          }}
          onClear={() => setClearing(true)}
          onSubmit={() => {
            if (!defaultModelCanSubmit(providers, value)) return;
            setSubmitting(true);
            setSaveError(null);
            void putDefaultModel(value)
              .then(() => {
                toast.success('默认模型已保存');
                setDraft(null);
                remote.reload();
              })
              .catch((error: unknown) => setSaveError(toActionError(error)))
              .finally(() => setSubmitting(false));
          }}
        />
      </CardContent>
      <DangerConfirm
        request={clearRequest}
        onClose={() => setClearing(false)}
        onDone={() => {
          setDraft(null);
          remote.reload();
        }}
      />
    </Card>
  );
}
