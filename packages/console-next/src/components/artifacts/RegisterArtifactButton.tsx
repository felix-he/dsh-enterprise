/**
 * @file 装配包上传登记
 * @desc 选择开发机打出的 tar 后先预览清单，确认框写明登记后立即成为全员最新，并展示版本号和桌面版本锚。
 *   确认后才上传登记。没有当前已发布桌面时按钮不可用。
 * @author TraeCode
 */
import { useMemo, useState } from 'react';
import { PlusIcon, TriangleAlertIcon } from 'lucide-react';

import { DangerConfirm, type DangerRequest } from '@/components/common/FormDialog';
import { Alert, AlertBody, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { FileInput } from '@/components/ui/file-input';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  previewArtifactUpload,
  registerArtifactUpload,
  type ArtifactUploadPreview,
} from '@/contracts/artifacts';
import { toActionError } from '@/lib/action-error';

/** 没有当前已发布桌面时，按钮旁的说明 */
export const NO_CURRENT_DESKTOP = '当前没有已发布桌面，不能登记';

/**
 * 确认框影响面。版本号和桌面版本锚来自包内清单
 * @param preview 预览结果
 * @returns 影响面文案
 */
export function artifactRegisterImpacts(preview: ArtifactUploadPreview): string[] {
  return [
    '登记后这份装配包立即成为全员最新。',
    `版本 ${preview.version}，桌面版本锚 ${preview.desktopVersion}。`,
  ];
}

export function RegisterArtifactButton({
  disabledReason,
  onDone,
}: {
  /** 非空时按钮不可用，原文显示在按钮旁 */
  disabledReason: string | null;
  onDone: () => void;
}) {
  const [reading, setReading] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, setPending] = useState<{ file: File; preview: ArtifactUploadPreview } | null>(
    null,
  );

  const request = useMemo<DangerRequest | null>(() => {
    if (!pending) return null;
    const { file, preview } = pending;
    return {
      title: `登记装配包 ${preview.version}`,
      confirmLabel: '登记装配包',
      successMessage: '装配包已登记',
      impacts: artifactRegisterImpacts(preview),
      run: async () => {
        await registerArtifactUpload(file);
      },
    };
  }, [pending]);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setReading(true);
    setFailure(null);
    try {
      const preview = await previewArtifactUpload(file);
      setPending({ file, preview });
    } catch (err) {
      setFailure(toActionError(err).message);
    } finally {
      setReading(false);
    }
  };

  return (
    <div className="flex items-center gap-2">
      <FileInput
        accept=".tar,application/x-tar"
        aria-label="选择装配包"
        showName={false}
        buttonVariant="default"
        disabled={disabledReason !== null || reading}
        buttonLabel={
          <>
            <PlusIcon />
            登记装配包
          </>
        }
        onFile={(file) => void pick(file)}
      />
      {disabledReason ? (
        <span className="text-meta text-muted-foreground">{disabledReason}</span>
      ) : null}
      <DangerConfirm request={request} onClose={() => setPending(null)} onDone={onDone} />
      <Dialog
        open={failure !== null}
        onOpenChange={(open) => (open ? undefined : setFailure(null))}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>不能登记这份装配包</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <Alert variant="danger">
              <TriangleAlertIcon />
              <AlertBody>
                <AlertTitle>登记被拒绝</AlertTitle>
                <AlertDescription>{failure}</AlertDescription>
              </AlertBody>
            </Alert>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setFailure(null)}>
              关闭
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
