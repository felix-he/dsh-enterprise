/**
 * @file 正文快照列表与恢复
 * @author felix-he
 */
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { ApiError } from '@/api';
import {
  listAdminSnapshots,
  restoreAdminSnapshot,
  type KbSnapshotMeta,
} from '@/contracts/kb-maintain';
import { formatActivityTime } from '@/lib/format';

export interface SnapshotSheetProps {
  vaultId: string;
  path: string | null;
  open: boolean;
  onClose: () => void;
  onRestored: () => void;
}

export function SnapshotSheet({ vaultId, path, open, onClose, onRestored }: SnapshotSheetProps) {
  const [items, setItems] = useState<KbSnapshotMeta[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open || !path) return;
    setLoading(true);
    void listAdminSnapshots(vaultId, path)
      .then((r) => setItems(r.snapshots))
      .catch(() => setItems([]))
      .finally(() => setLoading(false));
  }, [open, vaultId, path]);

  async function restore(id: string) {
    try {
      await restoreAdminSnapshot(vaultId, id, path ?? undefined);
      toast.success('已从快照恢复');
      onRestored();
      onClose();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : '恢复失败');
    }
  }

  return (
    <Sheet open={open} onOpenChange={(v) => !v && onClose()}>
      <SheetContent side="right" className="w-full sm:max-w-md">
        <SheetHeader>
          <SheetTitle>正文快照</SheetTitle>
          <SheetDescription className="font-mono text-xs">{path ?? '—'}</SheetDescription>
        </SheetHeader>
        <SheetBody className="space-y-2">
          {loading ? (
            <p className="text-sm text-muted-foreground">加载中…</p>
          ) : items.length === 0 ? (
            <p className="text-sm text-muted-foreground">暂无快照（新建不留前版）。</p>
          ) : (
            items.map((s) => (
              <div
                key={s.id}
                className="flex items-center justify-between gap-2 rounded border p-2"
              >
                <span className="text-sm">
                  <span className="text-muted-foreground">{s.reason}</span>
                  <br />
                  <span className="font-mono text-xs">{formatActivityTime(s.createdAt)}</span>
                </span>
                <Button size="xs" onClick={() => void restore(s.id)}>
                  恢复
                </Button>
              </div>
            ))
          )}
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
}
