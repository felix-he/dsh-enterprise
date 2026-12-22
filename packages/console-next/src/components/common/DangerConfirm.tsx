/**
 * @file 危险动作确认
 * @desc AlertDialog：影响面、取消为默认焦点、确认中锁定 Esc，失败留在框内。
 *   request 须为 useMemo 产物。调用方从 FormDialog 引入，保持组合件入口不变
 * @author TraeCode
 */
import { useState } from 'react';
import { Loader2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { ActionErrorAlert } from '@/components/common/ActionErrorAlert';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useRetainedValue } from '@/hooks/useRetainedValue';
import { toActionError, type ActionError } from '@/lib/action-error';

/** 危险确认的稳定描述。request 须为 useMemo 产物，关闭动画期间由内部保留最后一次非空值 */
export interface DangerRequest {
  title: string;
  /** 影响面，建议 3 条（§8.5） */
  impacts: string[];
  /** 确认按钮动词，不用「确定」 */
  confirmLabel: string;
  tone?: 'default' | 'destructive';
  /** 成功 toast「{对象}已{动作}」；可为函数，参数为 run 的返回值 */
  successMessage: string | ((result: unknown) => string);
  /** 操作成功但有后续清理待处理时呈现 warning toast */
  warningMessage?: (result: unknown) => string | null;
  /** 失败必须 throw，由本组件按 §8.4 留在对话框内 */
  run: () => Promise<unknown>;
}

export function DangerConfirm({
  request,
  onClose,
  onDone,
}: {
  /** 非空即打开 */
  request: DangerRequest | null;
  onClose: () => void;
  /** 成功或 404 刷新后的列表 refetch */
  onDone: () => void;
}) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<ActionError | null>(null);
  const shown = useRetainedValue(request);

  const close = () => {
    if (submitting) return;
    setError(null);
    onClose();
  };

  const confirm = async () => {
    if (!request) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await request.run();
      const msg =
        typeof request.successMessage === 'function'
          ? request.successMessage(result)
          : request.successMessage;
      const warning = request.warningMessage?.(result);
      if (warning) toast.warning(warning);
      toast.success(msg);
      setSubmitting(false);
      setError(null);
      onClose();
      onDone();
      return;
    } catch (err) {
      setSubmitting(false);
      const actionError = toActionError(err);
      if (actionError.kind === 'unauthorized') {
        toast.error(actionError.message);
        return;
      }
      setError(actionError);
      return;
    }
  };

  return (
    <AlertDialog open={request !== null} onOpenChange={(open) => (open ? undefined : close())}>
      <AlertDialogContent onEscapeKeyDown={(event) => submitting && event.preventDefault()}>
        <AlertDialogHeader>
          <AlertDialogTitle>{shown?.title ?? ''}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <ul className="list-disc pl-5">
              {(shown?.impacts ?? []).map((impact) => (
                <li key={impact}>{impact}</li>
              ))}
            </ul>
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error ? (
          <ActionErrorAlert
            error={error}
            onRefresh={() => {
              setError(null);
              onClose();
              onDone();
            }}
          />
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={submitting}>取消</AlertDialogCancel>
          <AlertDialogAction
            variant={shown?.tone === 'destructive' ? 'destructive' : 'default'}
            disabled={submitting}
            onClick={(event) => {
              event.preventDefault();
              void confirm();
            }}
          >
            {submitting ? <Loader2Icon className="animate-spin" /> : null}
            {shown?.confirmLabel ?? ''}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
