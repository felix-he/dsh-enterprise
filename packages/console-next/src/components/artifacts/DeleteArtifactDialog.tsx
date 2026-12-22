/**
 * @file 装配包硬删确认
 * @desc 仅对已撤回版本：删除登记行与 DATA_DIR 落盘，不可恢复；误删可重新上传登记。
 *   危险确认样式对齐撤回对话框。
 * @author felix-he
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
import { deleteArtifact, type Artifact } from '@/contracts/artifacts';
import { useRetainedValue } from '@/hooks/useRetainedValue';
import { toActionError, type ActionError } from '@/lib/action-error';

export interface DeleteArtifactDialogProps {
  target: Pick<Artifact, 'artifactId' | 'version'> | null;
  onClose: () => void;
  onDone: () => void;
}

export function DeleteArtifactDialog({ target, onClose, onDone }: DeleteArtifactDialogProps) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<ActionError | null>(null);
  const shown = useRetainedValue(target);
  const label = shown ? `${shown.artifactId}@${shown.version}` : '';

  const close = () => {
    if (submitting) return;
    setError(null);
    onClose();
  };

  const confirm = async () => {
    if (!target) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await deleteArtifact(target.artifactId, target.version);
      if (res.warning) toast.warning(res.warning);
      toast.success(`装配包 ${label} 已删除`);
      setSubmitting(false);
      onClose();
      onDone();
    } catch (err) {
      setSubmitting(false);
      setError(toActionError(err));
    }
  };

  return (
    <AlertDialog open={target !== null} onOpenChange={(open) => (open ? undefined : close())}>
      <AlertDialogContent onEscapeKeyDown={(event) => submitting && event.preventDefault()}>
        <AlertDialogHeader>
          <AlertDialogTitle>{`确认删除 ${label}？`}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="flex flex-col gap-2">
              <ul className="list-disc pl-5">
                <li>登记记录与服务器上的 tar、解压目录将被永久清除。</li>
                <li>列表中不再显示该版本；组成透视与下载均不可用。</li>
                <li>已下发的终端不受影响；需要时可重新上传同版本 tar 登记。</li>
              </ul>
              <p>此操作不可恢复。</p>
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
            确认删除
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
