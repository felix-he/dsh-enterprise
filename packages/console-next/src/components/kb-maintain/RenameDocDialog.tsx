/**
 * @file 重命名：入链确认后写新删旧
 * @author felix-he
 */
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { ApiError } from '@/api';
import {
  deleteAdminDoc,
  getAdminDoc,
  listAdminBacklinks,
  putAdminDoc,
  type KbBacklink,
} from '@/contracts/kb-maintain';

export interface RenameDocDialogProps {
  vaultId: string;
  open: boolean;
  fromPath: string;
  content: string;
  onClose: () => void;
  onDone: (newPath: string, newSha: string) => void;
}

export function RenameDocDialog({
  vaultId,
  open,
  fromPath,
  content,
  onClose,
  onDone,
}: RenameDocDialogProps) {
  const [toPath, setToPath] = useState(fromPath);
  const [links, setLinks] = useState<KbBacklink[] | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setToPath(fromPath);
    setLinks(null);
    void listAdminBacklinks(vaultId, fromPath)
      .then((r) => setLinks(r.links))
      .catch(() => setLinks([]));
  }, [open, vaultId, fromPath]);

  const target = toPath.trim().endsWith('.md') ? toPath.trim() : `${toPath.trim()}.md`;

  async function confirm() {
    if (!target || target === fromPath) return;
    setBusy(true);
    try {
      try {
        await getAdminDoc(vaultId, target);
        toast.error('目标路径已存在，请更换路径');
        return;
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 404)) throw err;
      }
      const putRes = await putAdminDoc(vaultId, target, content, null);
      try {
        await deleteAdminDoc(vaultId, fromPath);
      } catch (deleteErr) {
        try {
          await deleteAdminDoc(vaultId, target);
        } catch {
          // 回滚尽力而为
        }
        throw deleteErr;
      }
      toast.success('已重命名');
      onDone(target, putRes.sha256);
      onClose();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : '重命名失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>重命名</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <Input value={target} onChange={(e) => setToPath(e.target.value)} aria-label="新路径" />
          {links === null ? (
            <p className="text-sm text-muted-foreground">正在扫描入链…</p>
          ) : links.length === 0 ? (
            <p className="text-sm text-muted-foreground">无其他文档指向此路径。</p>
          ) : (
            <div className="max-h-40 space-y-2 overflow-auto text-sm">
              <p className="font-medium">仍指向旧路径的链接（不会自动改写）：</p>
              <ul className="list-disc pl-5">
                {links.map((l) => (
                  <li key={`${l.fromPath}:${l.raw}`}>
                    <span className="font-mono text-xs">{l.fromPath}</span> — {l.raw}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            取消
          </Button>
          <Button onClick={() => void confirm()} disabled={busy || !target || target === fromPath}>
            确认
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
