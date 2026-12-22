/**
 * @file 附件按路径上传
 * @author felix-he
 */
import { useState } from 'react';
import { toast } from 'sonner';
import { ApiError } from '@/api';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { FileInput } from '@/components/ui/file-input';
import { Input } from '@/components/ui/input';
import { putAdminAsset } from '@/contracts/kb-maintain';

export interface AssetUploadDialogProps {
  vaultId: string;
  open: boolean;
  onClose: () => void;
}

export function AssetUploadDialog({ vaultId, open, onClose }: AssetUploadDialogProps) {
  const [path, setPath] = useState('assets/');
  const [file, setFile] = useState<File | null>(null);

  async function upload() {
    if (!file || !path.trim()) return;
    try {
      const buf = await file.arrayBuffer();
      await putAdminAsset(vaultId, path.trim(), buf);
      toast.success('附件已上传');
      onClose();
      setFile(null);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : '上传失败');
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>上传附件</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <Input value={path} onChange={(e) => setPath(e.target.value)} aria-label="vault 内路径" />
          <FileInput aria-label="选择文件" file={file} onFile={(next) => setFile(next ?? null)} />
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            取消
          </Button>
          <Button onClick={() => void upload()} disabled={!file || !path.trim()}>
            上传
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
