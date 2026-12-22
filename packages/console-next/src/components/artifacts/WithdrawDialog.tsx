/**
 * @file 装配包撤回确认
 * @desc 研发标准 §8.5 危险动作：AlertDialog 标题「确认撤回 {对象}？」+ 影响面 + 不可恢复说明，
 *   取消为默认焦点（Radix 默认）、确认按钮 destructive。提交中确认按钮转圈且 Esc / 取消不可用；
 *   成功关闭 + toast「装配包 {对象} 已撤回」+ 调用方 refetch；失败按 §8.4 在对话框内显示 Alert 且不关闭，
 *   404 提供「刷新」。撤回的是最新已登记版本时，影响面写明适配锚的回落值（server 以最新已登记装配包为锚）
 * @author TraeCode
 */
import { useState } from 'react';
import { Loader2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { ActionErrorAlert } from '@/components/common/FormDialog';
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
import { withdrawArtifact, type Artifact } from '@/contracts/artifacts';
import { useRetainedValue } from '@/hooks/useRetainedValue';
import { toActionError, type ActionError } from '@/lib/action-error';

export interface WithdrawRequest {
  target: Pick<Artifact, 'artifactId' | 'version'>;
  /** 撤回后适配锚的变化：null 表示该版本不是最新已登记版本，锚不变 */
  anchorShift: { from: string | null; to: string | null } | null;
}

export interface WithdrawDialogProps {
  /** 非空即打开；须为稳定引用（useMemo） */
  request: WithdrawRequest | null;
  onClose: () => void;
  onDone: () => void;
}

export function WithdrawDialog({ request, onClose, onDone }: WithdrawDialogProps) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<ActionError | null>(null);
  const shown = useRetainedValue(request);
  const label = shown ? `${shown.target.artifactId}@${shown.target.version}` : '';
  const anchorShift = shown?.anchorShift ?? null;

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
      await withdrawArtifact(request.target.artifactId, request.target.version);
      toast.success(`装配包 ${label} 已撤回`);
      setSubmitting(false);
      onClose();
      onDone();
    } catch (err) {
      setSubmitting(false);
      setError(toActionError(err));
    }
  };

  return (
    <AlertDialog open={request !== null} onOpenChange={(open) => (open ? undefined : close())}>
      <AlertDialogContent onEscapeKeyDown={(event) => submitting && event.preventDefault()}>
        <AlertDialogHeader>
          <AlertDialogTitle>{`确认撤回 ${label}？`}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="flex flex-col gap-2">
              <ul className="list-disc pl-5">
                <li>该版本从可发布集合中移除，下载接口不再提供它。</li>
                {anchorShift ? (
                  <li>
                    {`它是最新已登记版本：适配锚将从 ${anchorShift.from ?? '—'} 回落到 ${
                      anchorShift.to ?? '无（不再按适配锚拦截）'
                    }，高于新锚的待发布桌面版本会被拦截。`}
                  </li>
                ) : null}
                <li>已下发的终端不受影响。</li>
              </ul>
              <p>此操作不可恢复：控制台没有恢复撤回的接口。</p>
            </div>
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
            variant="destructive"
            disabled={submitting}
            onClick={(event) => {
              event.preventDefault();
              void confirm();
            }}
          >
            {submitting ? <Loader2Icon className="animate-spin" /> : null}
            确认撤回
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
